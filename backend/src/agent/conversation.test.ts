import { describe, expect, it } from 'vitest';
import {
  type ConversationStore,
  createAgentConversation,
  createConversationStore,
} from './conversation.js';

const USER = 'admin-1';
const OTHER = 'admin-2';
const BASE = 1_700_000_000_000;

function harness(options?: {
  store?: ConversationStore;
  confirmTtlMs?: number;
  sessionTtlMs?: number;
  maxSessions?: number;
}) {
  let now = BASE;
  const conversation = createAgentConversation({
    now: () => now,
    store: options?.store,
    confirmTtlMs: options?.confirmTtlMs,
    sessionTtlMs: options?.sessionTtlMs,
    maxSessions: options?.maxSessions,
  });
  return {
    conversation,
    advance(ms: number) {
      now += ms;
    },
  };
}

describe('AgentConversation 生命周期', () => {
  it('会话超过 TTL 后过期，清理台账并允许带历史重建', () => {
    const store = createConversationStore();
    const { conversation, advance } = harness({ store, sessionTtlMs: 1000 });
    const begun = conversation.beginTurn({ userId: USER, kind: 'message' });
    expect(begun.ok).toBe(true);
    if (!begun.ok) return;
    const sessionId = begun.session.id;

    advance(1001);
    expect(conversation.beginTurn({ userId: USER, kind: 'regenerate', sessionId })).toEqual({
      ok: false,
      reason: 'session_missing',
    });
    expect(store.sessions.has(sessionId)).toBe(false);
    const resumed = conversation.beginTurn({
      userId: USER,
      kind: 'message',
      sessionId,
      history: [{ role: 'user', content: '继续' }],
    });
    expect(resumed.ok).toBe(true);
    if (resumed.ok) expect(resumed.resumed).toBe(true);
  });

  it('超过 MAX_SESSIONS 时按 updatedAt 淘汰最旧会话', () => {
    const store = createConversationStore();
    const { conversation, advance } = harness({ store, maxSessions: 2 });
    const first = conversation.beginTurn({ userId: USER, kind: 'message' });
    if (!first.ok) throw new Error('first failed');
    advance(10);
    conversation.beginTurn({ userId: USER, kind: 'message' });
    advance(10);
    conversation.beginTurn({ userId: USER, kind: 'message' });
    expect(store.sessions.size).toBe(2);
    expect(store.sessions.has(first.session.id)).toBe(false);
    expect(
      conversation.beginTurn({ userId: USER, kind: 'regenerate', sessionId: first.session.id }),
    ).toEqual({ ok: false, reason: 'session_missing' });
  });

  it('确认令牌过期后拒绝消费并清理，无法被重用', () => {
    const { conversation, advance } = harness({ confirmTtlMs: 1000 });
    const begun = conversation.beginTurn({ userId: USER, kind: 'message' });
    if (!begun.ok) throw new Error('begin failed');
    const issued = conversation.issueConfirm({
      userId: USER,
      sessionId: begun.session.id,
      toolCallId: 'call-1',
      toolName: 'delete_note',
      args: { slug: 'abc' },
      clientMessageId: 'msg-1',
    });
    expect(issued.expiresInMs).toBe(1000);
    advance(1001);
    expect(
      conversation.consumeConfirm({
        userId: USER,
        sessionId: begun.session.id,
        confirmToken: issued.token,
        clientMessageId: 'msg-1',
      }),
    ).toEqual({ ok: false, reason: 'expired' });
    expect(
      conversation.consumeConfirm({
        userId: USER,
        sessionId: begun.session.id,
        confirmToken: issued.token,
        clientMessageId: 'msg-1',
      }),
    ).toEqual({ ok: false, reason: 'invalid' });
  });

  it('同一确认令牌并发消费只有一个成功', async () => {
    const { conversation } = harness();
    const begun = conversation.beginTurn({ userId: USER, kind: 'message' });
    if (!begun.ok) throw new Error('begin failed');
    const issued = conversation.issueConfirm({
      userId: USER,
      sessionId: begun.session.id,
      toolCallId: 'call-1',
      toolName: 'delete_note',
      args: { slug: 'abc' },
    });
    const input = {
      userId: USER,
      sessionId: begun.session.id,
      confirmToken: issued.token,
    };
    const [a, b] = await Promise.all([
      Promise.resolve().then(() => conversation.consumeConfirm(input)),
      Promise.resolve().then(() => conversation.consumeConfirm(input)),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect([a, b].filter((r) => !r.ok)).toEqual([{ ok: false, reason: 'invalid' }]);
  });

  it('跨用户、跨会话、跨消息与篡改令牌均拒绝且不消费合法令牌', () => {
    const { conversation } = harness();
    const begun = conversation.beginTurn({ userId: USER, kind: 'message' });
    if (!begun.ok) throw new Error('begin failed');
    const issued = conversation.issueConfirm({
      userId: USER,
      sessionId: begun.session.id,
      toolCallId: 'call-1',
      toolName: 'delete_note',
      args: { slug: 'abc' },
      clientMessageId: 'msg-1',
    });
    const base = {
      userId: USER,
      sessionId: begun.session.id,
      confirmToken: issued.token,
      clientMessageId: 'msg-1',
    };
    expect(conversation.consumeConfirm({ ...base, userId: OTHER })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(conversation.consumeConfirm({ ...base, sessionId: 'other-session' })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(conversation.consumeConfirm({ ...base, clientMessageId: 'msg-2' })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(
      conversation.consumeConfirm({
        ...base,
        confirmToken: `${issued.token.slice(0, -2)}xx`,
      }),
    ).toEqual({ ok: false, reason: 'invalid' });
    // 以上拒绝不能消耗合法用户的令牌
    const ok = conversation.consumeConfirm({ ...base, userId: USER });
    expect(ok.ok).toBe(true);
  });

  it('新存储实例模拟进程重启：自包含令牌可一次性消费，并带历史恢复会话', () => {
    const first = harness();
    const begun = first.conversation.beginTurn({ userId: USER, kind: 'message' });
    if (!begun.ok) throw new Error('begin failed');
    const issued = first.conversation.issueConfirm({
      userId: USER,
      sessionId: begun.session.id,
      toolCallId: 'call-1',
      toolName: 'delete_note',
      args: { slug: 'abc' },
      clientMessageId: 'msg-1',
    });
    const second = harness({ store: createConversationStore() });
    const input = {
      userId: USER,
      sessionId: begun.session.id,
      confirmToken: issued.token,
      clientMessageId: 'msg-1',
    };
    const consumed = second.conversation.consumeConfirm(input);
    expect(consumed.ok).toBe(true);
    if (consumed.ok) {
      expect(consumed.pending.args).toEqual({ slug: 'abc' });
      expect(consumed.pending.toolName).toBe('delete_note');
    }
    // 恢复路径同样只允许一次性消费，且跨用户/跨会话/跨消息仍拒绝
    expect(second.conversation.consumeConfirm(input)).toEqual({ ok: false, reason: 'invalid' });
    expect(second.conversation.consumeConfirm({ ...input, userId: OTHER })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(second.conversation.consumeConfirm({ ...input, sessionId: 'other-session' })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(second.conversation.consumeConfirm({ ...input, clientMessageId: 'msg-2' })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    const resumed = second.conversation.beginTurn({
      userId: USER,
      kind: 'confirm',
      sessionId: begun.session.id,
      history: [{ role: 'user', content: '确认删除' }],
    });
    expect(resumed.ok).toBe(true);
    if (resumed.ok) expect(resumed.resumed).toBe(true);
  });

  it('篡改令牌内嵌参数或归属字段的签名会被拒绝', () => {
    const { conversation } = harness();
    const begun = conversation.beginTurn({ userId: USER, kind: 'message' });
    if (!begun.ok) throw new Error('begin failed');
    const issued = conversation.issueConfirm({
      userId: USER,
      sessionId: begun.session.id,
      toolCallId: 'call-1',
      toolName: 'delete_note',
      args: { slug: 'abc' },
    });
    const [body, signature] = issued.token.split('.');
    if (!body || !signature) throw new Error('invalid token');
    const tamperedPayload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    tamperedPayload.args = { slug: 'important-post' };
    const tampered = `${Buffer.from(JSON.stringify(tamperedPayload)).toString('base64url')}.${signature}`;
    expect(
      conversation.consumeConfirm({
        userId: USER,
        sessionId: begun.session.id,
        confirmToken: tampered,
      }),
    ).toEqual({ ok: false, reason: 'invalid' });
  });

  it('历史追加受 MAX_HISTORY 限制，regenerate 回退助手消息并返回最后一条用户消息', () => {
    const { conversation } = harness();
    const begun = conversation.beginTurn({ userId: USER, kind: 'message' });
    if (!begun.ok) throw new Error('begin failed');
    for (let i = 0; i < 40; i++) {
      conversation.appendHistory(begun.session, [{ role: 'user', content: `m${i}` }]);
    }
    expect(begun.session.history).toHaveLength(30);
    expect(begun.session.history[0]?.content).toBe('m10');
    conversation.appendHistory(begun.session, [{ role: 'assistant', content: '回答' }]);
    expect(conversation.rollbackAssistantHistory(begun.session)).toBe('m39');
    expect(begun.session.history.at(-1)?.content).toBe('m39');
  });

  it('其他用户的同名 sessionId 不可被覆盖', () => {
    const { conversation } = harness();
    const begun = conversation.beginTurn({ userId: USER, kind: 'message' });
    if (!begun.ok) throw new Error('begin failed');
    expect(
      conversation.beginTurn({
        userId: OTHER,
        kind: 'message',
        sessionId: begun.session.id,
        history: [{ role: 'user', content: '抢会话' }],
      }),
    ).toEqual({ ok: false, reason: 'session_conflict' });
    expect(conversation.hasOwnedSession(begun.session.id, USER)).toBe(true);
  });
});
