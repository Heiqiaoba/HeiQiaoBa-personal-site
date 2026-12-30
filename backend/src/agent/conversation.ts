import { hashConfirmArgs, signConfirmToken, verifyConfirmToken } from './confirm-token.js';
/**
 * Agent 会话与确认生命周期深模块。
 *
 * 单一接口收拢：会话归属与 TTL、历史裁剪与 regenerate 回退、确认令牌签发、
 * 验签与一次性消费。HTTP/SSE 适配只需 beginTurn / appendHistory / issueConfirm /
 * consumeConfirm，不再接触 session Map、pendingConfirms Map 或 HMAC 细节。
 *
 * 时钟与存储通过 options 注入（内部 seam），使过期、淘汰、并发消费和重启恢复
 * 都能在测试中直接驱动，无需真实等待或重置模块级单例。
 */
import type { HistoryMessage } from './provider.js';

export type ChatSession = {
  id: string;
  userId: string;
  history: HistoryMessage[];
  createdAt: number;
  updatedAt: number;
};

export type PendingConfirm = {
  token: string;
  sessionId: string;
  userId: string;
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  clientMessageId?: string;
  expiresAt: number;
};

export type ConversationStore = {
  sessions: Map<string, ChatSession>;
  pendingConfirms: Map<string, PendingConfirm>;
};

export type BeginTurnInput = {
  userId: string;
  sessionId?: string;
  kind: 'message' | 'regenerate' | 'confirm';
  history?: HistoryMessage[];
};

export type BeginTurnResult =
  | { ok: true; session: ChatSession; resumed: boolean }
  | { ok: false; reason: 'session_conflict' | 'session_missing' };

export type ConfirmIssueInput = {
  userId: string;
  sessionId: string;
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  clientMessageId?: string;
};

export type ConfirmIssueResult = { token: string; expiresInMs: number; expiresAt: number };

export type ConfirmConsumeInput = {
  userId: string;
  sessionId: string;
  confirmToken: string;
  clientMessageId?: string;
};

export type ConfirmConsumeResult =
  | { ok: true; pending: PendingConfirm }
  | { ok: false; reason: 'invalid' | 'expired' };

export type AgentConversation = {
  beginTurn(input: BeginTurnInput): BeginTurnResult;
  appendHistory(session: ChatSession, messages: HistoryMessage[]): void;
  rollbackAssistantHistory(session: ChatSession): string;
  hasOwnedSession(id: string, userId: string): boolean;
  issueConfirm(input: ConfirmIssueInput): ConfirmIssueResult;
  consumeConfirm(input: ConfirmConsumeInput): ConfirmConsumeResult;
  prune(): void;
};

export type AgentConversationOptions = {
  now?: () => number;
  store?: ConversationStore;
  sessionTtlMs?: number;
  confirmTtlMs?: number;
  maxSessions?: number;
  maxHistory?: number;
};

const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_CONFIRM_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_SESSIONS = 200;
const DEFAULT_MAX_HISTORY = 30;

export function createConversationStore(): ConversationStore {
  return { sessions: new Map(), pendingConfirms: new Map() };
}

export function createAgentConversation(options: AgentConversationOptions = {}): AgentConversation {
  const now = options.now ?? Date.now;
  const store = options.store ?? createConversationStore();
  const sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
  const confirmTtlMs = options.confirmTtlMs ?? DEFAULT_CONFIRM_TTL_MS;
  const maxSessions = options.maxSessions ?? DEFAULT_MAX_SESSIONS;
  const maxHistory = options.maxHistory ?? DEFAULT_MAX_HISTORY;
  /** 无台账（重启/多实例）恢复路径的进程内重放防护：token -> exp */
  const recoveredConsumed = new Map<string, number>();

  function prune() {
    const current = now();
    for (const [id, s] of store.sessions) {
      if (current - s.updatedAt > sessionTtlMs) store.sessions.delete(id);
    }
    for (const [token, p] of store.pendingConfirms) {
      if (current > p.expiresAt) store.pendingConfirms.delete(token);
    }
    for (const [token, exp] of recoveredConsumed) {
      if (current > exp) recoveredConsumed.delete(token);
    }
    if (store.sessions.size > maxSessions) {
      const oldest = [...store.sessions.values()]
        .sort((a, b) => a.updatedAt - b.updatedAt)
        .slice(0, store.sessions.size - maxSessions);
      for (const s of oldest) store.sessions.delete(s.id);
    }
  }

  function getSession(id: string, userId: string): ChatSession | undefined {
    prune();
    const session = store.sessions.get(id);
    if (!session || session.userId !== userId) return undefined;
    session.updatedAt = now();
    return session;
  }

  function createSession(id: string, userId: string, seedHistory: HistoryMessage[]): ChatSession {
    const createdAt = now();
    const created: ChatSession = {
      id,
      userId,
      history: seedHistory.slice(-maxHistory),
      createdAt,
      updatedAt: createdAt,
    };
    store.sessions.set(id, created);
    return created;
  }

  return {
    prune,
    hasOwnedSession(id: string, userId: string) {
      return getSession(id, userId) !== undefined;
    },
    beginTurn(input: BeginTurnInput): BeginTurnResult {
      prune();
      const { userId, kind, history } = input;
      const sessionId = input.sessionId ?? crypto.randomUUID();
      const existing = getSession(sessionId, userId);
      if (existing) return { ok: true, session: existing, resumed: false };

      // 任何携带 sessionId 的回合都不得覆盖其他用户的同名会话（含 regenerate / confirm）
      if (input.sessionId && store.sessions.has(sessionId)) {
        return { ok: false, reason: 'session_conflict' };
      }
      // 进程重启或超过 TTL 后，仅在客户端显式携带历史时允许重建会话（含确认回合）
      if (input.sessionId && !history?.length) {
        return { ok: false, reason: 'session_missing' };
      }
      const session = createSession(sessionId, userId, history ?? []);
      // 新会话可能触发 MAX_SESSIONS 淘汰，需再清理一次
      prune();
      return { ok: true, session, resumed: Boolean(input.sessionId) };
    },
    appendHistory(session: ChatSession, messages: HistoryMessage[]) {
      session.history.push(...messages);
      if (session.history.length > maxHistory) {
        session.history = session.history.slice(-maxHistory);
      }
      session.updatedAt = now();
    },
    rollbackAssistantHistory(session: ChatSession): string {
      while (
        session.history.length > 0 &&
        session.history.at(-1)?.role === 'assistant' &&
        session.history.at(-1)?.content
      ) {
        session.history.pop();
      }
      session.updatedAt = now();
      return [...session.history].reverse().find((m) => m.role === 'user')?.content ?? '';
    },
    issueConfirm(input: ConfirmIssueInput): ConfirmIssueResult {
      prune();
      const expiresAt = now() + confirmTtlMs;
      const token = signConfirmToken({
        userId: input.userId,
        sessionId: input.sessionId,
        toolCallId: input.toolCallId,
        toolName: input.toolName,
        clientMessageId: input.clientMessageId,
        args: input.args,
        argsHash: hashConfirmArgs(input.args),
        exp: expiresAt,
      });
      store.pendingConfirms.set(token, {
        token,
        sessionId: input.sessionId,
        userId: input.userId,
        toolCallId: input.toolCallId,
        toolName: input.toolName,
        args: input.args,
        clientMessageId: input.clientMessageId,
        expiresAt,
      });
      return { token, expiresInMs: Math.max(0, expiresAt - now()), expiresAt };
    },
    consumeConfirm(input: ConfirmConsumeInput): ConfirmConsumeResult {
      const current = now();
      // 先读台账再判过期：若先 prune 会把过期令牌误报成 invalid，丢失可观测性
      const candidate = store.pendingConfirms.get(input.confirmToken);
      if (candidate) {
        if (current > candidate.expiresAt) {
          store.pendingConfirms.delete(input.confirmToken);
          return { ok: false, reason: 'expired' };
        }
        const payload = verifyConfirmToken(input.confirmToken, current);
        if (!payload) return { ok: false, reason: 'invalid' };
        const valid =
          candidate.userId === input.userId &&
          candidate.sessionId === input.sessionId &&
          candidate.toolCallId === payload.toolCallId &&
          candidate.toolName === payload.toolName &&
          candidate.clientMessageId === input.clientMessageId &&
          payload.userId === input.userId &&
          payload.sessionId === input.sessionId &&
          payload.clientMessageId === input.clientMessageId &&
          payload.argsHash === hashConfirmArgs(candidate.args);
        // 全部校验通过后才一次性消费，避免越权请求删掉合法用户的令牌；
        // 本函数全程同步，两个并发消费不会在校验与删除之间交错
        if (!valid) return { ok: false, reason: 'invalid' };
        store.pendingConfirms.delete(input.confirmToken);
        // 同时登记重放防护：台账删除后，同一实例内不得再经恢复路径消费该令牌
        recoveredConsumed.set(input.confirmToken, payload.exp);
        return { ok: true, pending: candidate };
      }
      // 台账缺失（进程重启 / 多实例落到另一个实例）：凭自包含签名令牌恢复，
      // 由进程内 recoveredConsumed 保证该实例内不会重复执行
      const payload = verifyConfirmToken(input.confirmToken, current);
      if (!payload) return { ok: false, reason: 'invalid' };
      if (
        payload.userId !== input.userId ||
        payload.sessionId !== input.sessionId ||
        payload.clientMessageId !== input.clientMessageId ||
        recoveredConsumed.has(input.confirmToken)
      ) {
        return { ok: false, reason: 'invalid' };
      }
      recoveredConsumed.set(input.confirmToken, payload.exp);
      return {
        ok: true,
        pending: {
          token: input.confirmToken,
          sessionId: payload.sessionId,
          userId: payload.userId,
          toolCallId: payload.toolCallId,
          toolName: payload.toolName,
          args: payload.args,
          clientMessageId: payload.clientMessageId,
          expiresAt: payload.exp,
        },
      };
    },
  };
}
