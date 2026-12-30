import type { FastifyInstance } from 'fastify';
/**
 * Agent 演示路由测试：无需真实数据库，覆盖鉴权、mock 模型、SSE 工具链与二次确认。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const sessionByCookie = new Map<
  string,
  { userId: string; sessionId: string; role: 'admin' | 'guest' | 'user' }
>();

vi.mock('../lib/auth.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/auth.js')>();
  // 保留真实 context/requireAdmin 逻辑，只替换 Better Auth 的会话解析以隔离数据库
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
const { TOOL_REGISTRY } = await import('../agent/registry.js');

type SseEvent = { event: string; data: Record<string, unknown> };

function parseSse(body: string): SseEvent[] {
  return body
    .split('\n\n')
    .filter((chunk) => chunk.includes('event:'))
    .map((chunk) => {
      const event = chunk.match(/^event: (.+)$/m)?.[1] ?? '';
      const raw = chunk.match(/^data: (.+)$/m)?.[1] ?? '{}';
      return { event, data: JSON.parse(raw) as Record<string, unknown> };
    });
}

describe('Agent chat route', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  beforeEach(async () => {
    sessionByCookie.clear();
  });

  afterAll(async () => {
    await app.close();
  });

  const send = (body: object, cookie = 'admin-session') =>
    app.inject({
      method: 'POST',
      url: '/api/v1/agent/chat',
      headers: cookie ? { cookie: `session=${cookie}` } : {},
      payload: body,
    });

  it('拒绝未登录与非管理员访问', async () => {
    const anon = await send({ kind: 'message', message: '查标签' }, '');
    expect(anon.statusCode).toBe(401);

    sessionByCookie.set('user-session', { userId: 'u1', sessionId: 's1', role: 'user' });
    const normal = await send({ kind: 'message', message: '查标签' }, 'user-session');
    expect(normal.statusCode).toBe(403);
  });

  it('mock 模型跑通只读工具调用与文字总结全流程', async () => {
    sessionByCookie.set('admin-session', { userId: 'admin-1', sessionId: 's1', role: 'admin' });
    const res = await send({ kind: 'message', message: '查询站点配置' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');

    const events = parseSse(res.body);
    const meta = events.find((e) => e.event === 'meta');
    expect(meta?.data.mock).toBe(true);
    expect(meta?.data.model).toBe('mock-model');
    expect(Array.isArray(meta?.data.tools)).toBe(true);
    expect((meta?.data.tools as unknown[]).length).toBeGreaterThan(20);

    const start = events.find((e) => e.event === 'tool_start');
    expect(start?.data.name).toBe('get_public_config');
    expect(start?.data.requireConfirm).toBe(false);
    expect(typeof start?.data.startedAt).toBe('number');

    const result = events.find((e) => e.event === 'tool_result');
    expect(result?.data.ok).toBe(true);
    expect(String(result?.data.result)).toContain('demo');
    expect(typeof result?.data.durationMs).toBe('number');

    const text = events
      .filter((e) => e.event === 'text')
      .map((e) => String(e.data.delta))
      .join('');
    expect(text).toContain('get_public_config');
    expect(events.at(-1)?.event).toBe('done');
    expect(events.at(-1)?.data.awaitingConfirm).toBe(false);
  });

  it('写入工具需二次确认，拒绝时不执行任何工具', async () => {
    sessionByCookie.set('admin-session', { userId: 'admin-1', sessionId: 's1', role: 'admin' });
    const first = await send({ kind: 'message', message: '删除文章 abc123def456' });
    const events = parseSse(first.body);
    const required = events.find((e) => e.event === 'confirm_required');
    expect(required?.data.name).toBe('admin_delete_note');
    expect(events.at(-1)?.data.awaitingConfirm).toBe(true);
    const token = String(required?.data.confirmToken);

    const rejected = await send({
      kind: 'confirm',
      sessionId: String(events[0]?.data.sessionId),
      confirmToken: token,
      approved: false,
    });
    const rejectedEvents = parseSse(rejected.body);
    expect(rejectedEvents.some((e) => e.event === 'tool_start')).toBe(false);
    expect(
      rejectedEvents
        .filter((e) => e.event === 'text')
        .map((e) => e.data.delta)
        .join(''),
    ).toContain('已取消');

    // 令牌一次性：再次使用应被拒绝
    const reuse = await send({
      kind: 'confirm',
      sessionId: String(events[0]?.data.sessionId),
      confirmToken: token,
      approved: true,
    });
    expect(reuse.statusCode).toBe(400);
  });

  it('后端重启后凭签名令牌与客户端历史仍可完成确认', async () => {
    sessionByCookie.set('admin-session', { userId: 'admin-1', sessionId: 's1', role: 'admin' });
    const first = await send({ kind: 'message', message: '删除文章 abc123def456' });
    const events = parseSse(first.body);
    const token = String(events.find((e) => e.event === 'confirm_required')?.data.confirmToken);
    const sessionId = String(events[0]?.data.sessionId);

    // 新 Fastify 实例独享会话与待确认台账，等价于进程重启或落到另一个实例
    const restarted = await buildApp();
    await restarted.ready();
    const payload = {
      kind: 'confirm',
      sessionId,
      confirmToken: token,
      approved: true,
      history: [
        { role: 'user', content: '删除文章 abc123def456' },
        { role: 'assistant', content: '需要确认删除文章' },
      ],
    };
    try {
      const res = await restarted.inject({
        method: 'POST',
        url: '/api/v1/agent/chat',
        headers: { cookie: 'session=admin-session' },
        payload,
      });
      expect(res.statusCode).toBe(200);
      const resumed = parseSse(res.body);
      expect(resumed[0]?.data.resumed).toBe(true);
      expect(
        resumed.some((e) => e.event === 'tool_start' && e.data.name === 'admin_delete_note'),
      ).toBe(true);

      const reuse = await restarted.inject({
        method: 'POST',
        url: '/api/v1/agent/chat',
        headers: { cookie: 'session=admin-session' },
        payload,
      });
      expect(reuse.statusCode).toBe(400);
    } finally {
      await restarted.close();
    }
  });

  it('其他管理员不能消耗别人的确认令牌', async () => {
    sessionByCookie.set('admin-session', { userId: 'admin-1', sessionId: 's1', role: 'admin' });
    sessionByCookie.set('admin-session-b', { userId: 'admin-2', sessionId: 's2', role: 'admin' });
    const first = await send({ kind: 'message', message: '删除文章 abc123def456' });
    const events = parseSse(first.body);
    const sessionId = String(events[0]?.data.sessionId);
    const token = String(events.find((e) => e.event === 'confirm_required')?.data.confirmToken);
    expect(token.split('.')).toHaveLength(2);

    const hijack = await send(
      { kind: 'confirm', sessionId, confirmToken: token, approved: true },
      'admin-session-b',
    );
    expect(hijack.statusCode).toBe(400);

    // 合法管理员仍可确认（被拒绝的越权请求不得删除令牌）
    const owner = await send({
      kind: 'confirm',
      sessionId,
      confirmToken: token,
      approved: false,
    });
    expect(owner.statusCode).toBe(200);
    expect(
      parseSse(owner.body)
        .filter((e) => e.event === 'text')
        .map((e) => e.data.delta)
        .join(''),
    ).toContain('已取消');
  });

  it('携带历史上下文时后端重启后仍能续聊并理解追问', async () => {
    sessionByCookie.set('admin-session', { userId: 'admin-1', sessionId: 's1', role: 'admin' });
    const sessionId = '11111111-2222-4333-8444-555555555555';
    const res = await send({
      kind: 'message',
      message: '继续',
      sessionId,
      history: [
        { role: 'user', content: '查询标签' },
        {
          role: 'assistant',
          content: '[tool:list_tags] ok [{"name":"技术","count":6}]',
        },
        { role: 'assistant', content: '已执行 list_tags，共 6 个标签。' },
      ],
    });
    expect(res.statusCode).toBe(200);
    const events = parseSse(res.body);
    expect(events[0]?.data.sessionId).toBe(sessionId);
    expect(events[0]?.data.resumed).toBe(true);
    expect(events.find((e) => e.event === 'tool_start')?.data.name).toBe('list_tags');
  });

  it('客户端指定不存在的会话且无历史时拒绝，不静默创建新会话', async () => {
    sessionByCookie.set('admin-session', { userId: 'admin-1', sessionId: 's1', role: 'admin' });
    const missing = '99999999-8888-4333-8444-555555555555';
    const res = await send({ kind: 'message', message: '查询标签', sessionId: missing });
    expect(res.statusCode).toBe(400);
    expect(JSON.stringify(res.json())).toContain('会话不存在');

    const regen = await send({ kind: 'regenerate', sessionId: missing });
    expect(regen.statusCode).toBe(400);
  });

  it('参数校验与请求体验证生效', async () => {
    sessionByCookie.set('admin-session', { userId: 'admin-1', sessionId: 's1', role: 'admin' });
    const badBody = await send({ kind: 'unknown', message: 'hi' });
    expect(badBody.statusCode).toBe(400);
  });

  it('regenerate 回退上一条助手回复并重新生成，不重复追加用户提问', async () => {
    sessionByCookie.set('admin-session', { userId: 'admin-1', sessionId: 's1', role: 'admin' });
    const sessionId = '11111111-2222-4333-8444-555555555556';
    const first = await send({
      kind: 'message',
      message: '查询标签',
      sessionId,
      history: [{ role: 'user', content: '查询标签' }],
    });
    expect(first.statusCode).toBe(200);

    const regen = await send({ kind: 'regenerate', sessionId });
    expect(regen.statusCode).toBe(200);
    const events = parseSse(regen.body);
    expect(events.find((e) => e.event === 'tool_start')?.data.name).toBe('list_tags');
    expect(events.at(-1)?.event).toBe('done');
  });

  it('注册表中每条工具的 method + path 都对应真实 Fastify 路由', () => {
    for (const tool of TOOL_REGISTRY) {
      expect(
        app.hasRoute({ method: tool.method, url: tool.path }),
        `${tool.name} (${tool.method} ${tool.path}) 未找到对应路由`,
      ).toBe(true);
    }
    expect(TOOL_REGISTRY.length).toBeGreaterThan(20);
  });
});
