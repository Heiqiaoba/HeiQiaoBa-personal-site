/**
 * Agent 会话归属与确认令牌绑定回归测试（独立 app 实例，避免与 agent.test.ts 共享 20/min 路由限流）。
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const sessionByCookie = new Map<
  string,
  { userId: string; sessionId: string; role: 'admin' | 'guest' | 'user' }
>();

vi.mock('../lib/auth.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/auth.js')>();
  (actual.auth.api as { getSession: unknown }).getSession = async (ctx: { headers?: Headers }) => {
    const cookie = (ctx.headers?.get('cookie') ?? '').replace(/^session=/, '');
    const found = sessionByCookie.get(cookie);
    if (!found) return null;
    return {
      session: { id: found.sessionId },
      user: { id: found.userId, role: found.role, banned: false },
    };
  };
  return actual;
});

const { buildApp } = await import('../app.js');

function parseSse(body: string): Array<{ event: string; data: Record<string, unknown> }> {
  return body
    .split('\n\n')
    .filter((chunk) => chunk.includes('event:'))
    .map((chunk) => ({
      event: chunk.match(/^event: (.+)$/m)?.[1] ?? '',
      data: JSON.parse(chunk.match(/^data: (.+)$/m)?.[1] ?? '{}') as Record<string, unknown>,
    }));
}

describe('Agent 会话归属与 clientMessageId 绑定', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  beforeEach(() => {
    sessionByCookie.clear();
    sessionByCookie.set('admin-session', { userId: 'admin-1', sessionId: 's1', role: 'admin' });
  });

  afterAll(async () => {
    await app.close();
  });

  const send = (body: object, cookie = 'admin-session') =>
    app.inject({
      method: 'POST',
      url: '/api/v1/agent/chat',
      headers: { cookie: `session=${cookie}` },
      payload: body,
    });

  it('regenerate 携带历史时可在会话过期后重建', async () => {
    const sessionId = '11111111-2222-4333-8444-555555555557';
    const res = await send({
      kind: 'regenerate',
      sessionId,
      history: [{ role: 'user', content: '查询标签' }],
    });
    expect(res.statusCode).toBe(200);
    expect(parseSse(res.body)[0]?.data.resumed).toBe(true);
  });

  it('其他管理员不能用同一 sessionId 覆盖或接管已有会话', async () => {
    sessionByCookie.set('admin-session-b', { userId: 'admin-2', sessionId: 's2', role: 'admin' });
    const sessionId = '11111111-2222-4333-8444-555555555558';
    const first = await send({
      kind: 'message',
      message: '查询标签',
      sessionId,
      history: [{ role: 'user', content: '查询标签' }],
    });
    expect(first.statusCode).toBe(200);

    const hijack = await send(
      {
        kind: 'message',
        message: '查询标签',
        sessionId,
        history: [{ role: 'user', content: '查询标签' }],
      },
      'admin-session-b',
    );
    expect(hijack.statusCode).toBe(400);
    // 原用户会话仍可用
    const owner = await send({ kind: 'regenerate', sessionId });
    expect(owner.statusCode).toBe(200);
  });

  it('确认令牌绑定 clientMessageId，缺失或不匹配均拒绝', async () => {
    const first = await send({
      kind: 'message',
      message: '删除文章 abc123def456',
      clientMessageId: 'msg-1',
    });
    const events = parseSse(first.body);
    const sessionId = String(events[0]?.data.sessionId);
    const required = events.find((e) => e.event === 'confirm_required');
    expect(required?.data.clientMessageId).toBe('msg-1');
    const token = String(required?.data.confirmToken);

    const mismatch = await send({
      kind: 'confirm',
      sessionId,
      confirmToken: token,
      clientMessageId: 'msg-2',
      approved: true,
    });
    expect(mismatch.statusCode).toBe(400);

    const ok = await send({
      kind: 'confirm',
      sessionId,
      confirmToken: token,
      clientMessageId: 'msg-1',
      approved: false,
    });
    expect(ok.statusCode).toBe(200);
  });

  it('regenerate 携带历史也不能覆盖其他用户的同名会话', async () => {
    sessionByCookie.set('admin-session-b', { userId: 'admin-2', sessionId: 's2', role: 'admin' });
    const sessionId = '11111111-2222-4333-8444-555555555559';
    const first = await send({
      kind: 'message',
      message: '查询标签',
      sessionId,
      history: [{ role: 'user', content: '查询标签' }],
    });
    expect(first.statusCode).toBe(200);

    const hijack = await send(
      {
        kind: 'regenerate',
        sessionId,
        history: [{ role: 'user', content: '查询标签' }],
      },
      'admin-session-b',
    );
    expect(hijack.statusCode).toBe(400);
    // 原用户会话仍可用
    const owner = await send({ kind: 'regenerate', sessionId });
    expect(owner.statusCode).toBe(200);
  });
});
