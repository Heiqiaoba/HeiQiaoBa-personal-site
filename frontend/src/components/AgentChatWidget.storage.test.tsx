import { LEGACY_AGENT_STORAGE_KEY, agentConversationsKey } from '@/lib/agent-storage';
import { signOutAndClear } from '@/lib/auth-client';
/**
 * Agent 对话历史按用户隔离：切换账号不串会话，登出清理本地缓存。
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentChatWidget } from './AgentChatWidget';

let mockSession: { user: { id: string } } | null = { user: { id: 'user-a' } };

vi.mock('@/lib/auth-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth-client')>();
  return {
    ...actual,
    useSession: () => ({ data: mockSession }),
    signOut: vi.fn(async () => {}),
  };
});

function seed(key: string, title: string) {
  localStorage.setItem(
    key,
    JSON.stringify([
      {
        id: `conv-${title}`,
        title,
        updatedAt: Date.now(),
        messages: [
          {
            id: 'm1',
            role: 'user',
            text: title,
            createdAt: Date.now(),
            toolSteps: [],
          },
        ],
      },
    ]),
  );
}

function renderWidget() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AgentChatWidget />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: '管理员助手' }));
}

function sessionTitles(): string[] {
  return Array.from(document.querySelectorAll('.agent-chat-session')).map(
    (el) => el.textContent?.trim() ?? '',
  );
}

describe('AgentChatWidget 按用户隔离 localStorage', () => {
  beforeEach(() => {
    localStorage.clear();
    mockSession = { user: { id: 'user-a' } };
    seed(agentConversationsKey('user-a'), '用户A私密会话');
    seed(agentConversationsKey('user-b'), '用户B私密会话');
  });

  it('只加载当前登录用户的会话，切换账号后不残留他人会话', () => {
    const { rerender } = render(
      <QueryClientProvider client={new QueryClient()}>
        <AgentChatWidget />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '管理员助手' }));
    expect(sessionTitles()).toEqual(['用户A私密会话']);

    mockSession = { user: { id: 'user-b' } };
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <AgentChatWidget />
      </QueryClientProvider>,
    );
    expect(sessionTitles()).toEqual(['用户B私密会话']);
  });

  it('登出时清空所有用户键与旧版无前缀键', async () => {
    localStorage.setItem(LEGACY_AGENT_STORAGE_KEY, JSON.stringify([{ id: 'legacy' }]));
    renderWidget();
    // 即使 signOut 网络请求失败，本地缓存也必须清理（signOutAndClear 的 finally 保证）
    await signOutAndClear().catch(() => {});
    expect(localStorage.length).toBe(0);
  });

  it('持久化最多 20 条会话且仅保留角色与正文，不含工具原始结果', () => {
    const key = agentConversationsKey('user-a');
    const many = Array.from({ length: 25 }, (_, i) => ({
      id: `conv-${i}`,
      title: `会话 ${i}`,
      updatedAt: Date.now() - i * 1000,
      messages: [
        {
          id: `m-${i}`,
          role: 'user',
          text: `提问 ${i}`,
          createdAt: Date.now(),
          toolSteps: [{ toolCallId: 'c1', name: 'list_tags', result: '敏感工具原始结果' }],
          pendingConfirm: {
            token: 'secret-token',
            toolCallId: 'c1',
            name: 'admin_delete_note',
            displayName: '删除文章',
            args: {},
            expiresAt: Date.now() + 300000,
          },
        },
      ],
    }));
    localStorage.setItem(key, JSON.stringify(many));
    renderWidget();
    const stored = JSON.parse(localStorage.getItem(key) ?? '[]') as Array<{
      messages: Array<Record<string, unknown>>;
    }>;
    expect(stored).toHaveLength(20);
    expect(stored[0]?.messages[0]).toMatchObject({
      role: 'user',
      text: '提问 0',
    });
    expect(stored[0]?.messages[0]).not.toHaveProperty('toolSteps');
    expect(stored[0]?.messages[0]).not.toHaveProperty('pendingConfirm');
    expect(JSON.stringify(stored)).not.toContain('敏感工具原始结果');
  });

  it('同步拿到登录态时，直接加载仅含 role/text 的旧缓存也能正常渲染', () => {
    localStorage.setItem(
      agentConversationsKey('user-a'),
      JSON.stringify([
        {
          id: 'conv-legacy',
          title: '旧版精简会话',
          updatedAt: Date.now(),
          messages: [{ id: 'm1', role: 'assistant', text: '历史回答', createdAt: Date.now() }],
        },
      ]),
    );
    renderWidget();
    expect(screen.getByText('历史回答')).toBeTruthy();
  });
});
