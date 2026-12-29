/**
 * Agent 对话历史的本地存储：按用户 ID 分键，登出时清理，避免多账号串会话。
 *
 * 使用泛型而非导入组件类型，保持存储层与 UI 解耦；旧版无用户前缀的键
 * 仅供登出清扫，不再读写。
 */
export const LEGACY_AGENT_STORAGE_KEY = 'heiqiaoba-agent-conversations';
const KEY_PREFIX = `${LEGACY_AGENT_STORAGE_KEY}:`;

export function agentConversationsKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

export function loadAgentConversations<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c): c is T =>
        Boolean(c) &&
        typeof c === 'object' &&
        typeof (c as { id?: unknown }).id === 'string' &&
        Array.isArray((c as { messages?: unknown }).messages),
    );
  } catch {
    return [];
  }
}

export function saveAgentConversations<T>(key: string, items: T[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // 存储不可用时退化为仅内存会话
  }
}

/**
 * 登出时清空全部 Agent 对话缓存，包括旧版无前缀键。
 */
export function clearAgentConversations(): void {
  try {
    localStorage.removeItem(LEGACY_AGENT_STORAGE_KEY);
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key?.startsWith(KEY_PREFIX)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    // 存储不可用时忽略
  }
}
