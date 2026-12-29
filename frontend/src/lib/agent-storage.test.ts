/**
 * Agent 对话本地存储回归测试：按用户 ID 分键、登出时清空含旧版无前缀键。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  LEGACY_AGENT_STORAGE_KEY,
  agentConversationsKey,
  clearAgentConversations,
  loadAgentConversations,
  saveAgentConversations,
} from './agent-storage';

describe('agent-storage 按用户隔离与登出清理', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('不同用户使用不同存储键且互不读取对方数据', () => {
    const keyA = agentConversationsKey('user-a');
    const keyB = agentConversationsKey('user-b');
    expect(keyA).not.toBe(keyB);

    saveAgentConversations(keyA, [{ id: 'c1', title: '用户A会话', messages: [] }]);
    expect(loadAgentConversations<{ id: string; title: string }>(keyA)).toEqual([
      { id: 'c1', title: '用户A会话', messages: [] },
    ]);
    expect(loadAgentConversations(keyB)).toEqual([]);
  });

  it('clearAgentConversations 清空全部用户键与旧版无前缀键', () => {
    saveAgentConversations(agentConversationsKey('user-a'), [{ id: 'c1' }]);
    saveAgentConversations(agentConversationsKey('user-b'), [{ id: 'c2' }]);
    localStorage.setItem(LEGACY_AGENT_STORAGE_KEY, JSON.stringify([{ id: 'legacy' }]));

    clearAgentConversations();

    expect(localStorage.length).toBe(0);
  });
});
