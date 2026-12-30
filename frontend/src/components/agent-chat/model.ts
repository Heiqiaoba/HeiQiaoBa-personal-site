/**
 * Agent 浮窗共享的数据模型、常量与纯函数。
 * 从 AgentChatWidget.tsx 拆出，避免状态组件与纯数据逻辑混在一起。
 */
import type { Viewport } from '@/lib/agent-fab-position';

export type ToolStep = {
  toolCallId: string;
  name: string;
  displayName: string;
  args: Record<string, unknown>;
  status: 'running' | 'success' | 'error' | 'cancelled';
  result?: string;
  sideEffect?: 'read' | 'write' | 'destructive';
  startedAt?: number;
  durationMs?: number;
};

export type PendingConfirm = {
  token: string;
  toolCallId: string;
  name: string;
  displayName: string;
  reason?: string;
  args: Record<string, unknown>;
  /** 触发本次确认的用户消息 ID，与服务端 clientMessageId 绑定 */
  clientMessageId?: string;
  expiresAt: number;
};

export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  toolSteps: ToolStep[];
  pendingConfirm?: PendingConfirm;
  feedback?: 'up' | 'down';
  error?: string;
  streaming?: boolean;
};

export type Conversation = {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
};

export const MAX_STORED_CONVERSATIONS = 20;
export const MAX_BACKEND_HISTORY = 20;
export const MAX_STORED_MESSAGE_CHARS = 8000;
export const QUICK_PROMPTS = ['查询已发布文章', '查询草稿', '查询标签', '查询站点配置'];
export const DAY_MS = 24 * 60 * 60 * 1000;
export const CONFIRM_TTL_MS = 5 * 60 * 1000;

export const uid = () => crypto.randomUUID();
export const getViewport = (): Viewport => ({
  width: window.innerWidth,
  height: window.innerHeight,
});

/**
 * 持久层只存 role/text；恢复时补齐 UI 所需的空 toolSteps 并清除不可复用的待确认令牌。
 * 必须在 useState 初始化阶段就调用：同步拿到登录态时不会出现异步归一化空窗。
 */
export function normalizeConversations(raw: Conversation[]): Conversation[] {
  return raw.map((c) => ({
    ...c,
    messages: (Array.isArray(c.messages) ? c.messages : []).map((m) => ({
      ...m,
      toolSteps: Array.isArray(m.toolSteps) ? m.toolSteps : [],
      pendingConfirm: undefined,
    })),
  }));
}

export function formatArgs(args: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(args).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]);
}

export function formatDuration(ms?: number): string {
  if (ms === undefined) return '';
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(seconds / 60);
  return `${String(mins).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export function groupSessions(list: Conversation[]) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const groups = [
    { label: '今天', items: [] as Conversation[] },
    { label: '昨天', items: [] as Conversation[] },
    { label: '近 7 天', items: [] as Conversation[] },
    { label: '更早', items: [] as Conversation[] },
  ];
  for (const c of [...list].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const bucket =
      c.updatedAt >= startOfToday
        ? groups[0]
        : c.updatedAt >= startOfToday - DAY_MS
          ? groups[1]
          : c.updatedAt >= startOfToday - 7 * DAY_MS
            ? groups[2]
            : groups[3];
    if (bucket) bucket.items.push(c);
  }
  return groups.filter((g) => g.items.length > 0);
}

export function makeConversation(title = '新对话'): Conversation {
  return { id: uid(), title, updatedAt: Date.now(), messages: [] };
}

export function historyFrom(messages: ChatMessage[]) {
  return messages
    .filter((m) => !m.streaming && m.text.trim())
    .slice(-MAX_BACKEND_HISTORY)
    .map((m) => ({ role: m.role, content: m.text.slice(0, 4000) }));
}
