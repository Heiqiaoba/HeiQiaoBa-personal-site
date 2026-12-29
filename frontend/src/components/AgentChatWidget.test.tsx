import { agentConversationsKey } from '@/lib/agent-storage';
/**
 * 管理员助手浮窗回归测试：工具轨迹 <details> 展开/收起时不得因 React 合成事件
 * 复用（currentTarget 置空）抛出 "Cannot read properties of null (reading 'open')"。
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentChatWidget } from './AgentChatWidget';

vi.mock('@/lib/auth-client', () => ({
  useSession: () => ({ data: { user: { id: 'user-a' } } }),
}));

const STORAGE_KEY = agentConversationsKey('user-a');

function seedConversation() {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify([
      {
        id: 'conv-1',
        title: '查询标签',
        updatedAt: Date.now(),
        messages: [
          {
            id: 'msg-1',
            role: 'user',
            text: '查询标签',
            createdAt: Date.now(),
            toolSteps: [],
          },
          {
            id: 'msg-2',
            role: 'assistant',
            text: '已查询到标签',
            createdAt: Date.now(),
            toolSteps: [
              {
                toolCallId: 'call-1',
                name: 'list_tags',
                displayName: '查询标签',
                args: {},
                status: 'success',
                result: '["DSH"]',
                durationMs: 120,
              },
            ],
          },
        ],
      },
    ]),
  );
}

describe('AgentChatWidget 工具轨迹折叠', () => {
  beforeEach(() => {
    localStorage.clear();
    seedConversation();
  });

  it('切换 details 展开状态时不抛错且保留展开结果', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AgentChatWidget />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '管理员助手' }));

    const details = document.querySelector<HTMLDetailsElement>('details.agent-chat-tool');
    expect(details).not.toBeNull();
    if (!details) return;

    // jsdom 不实现 <details> 原生 toggle，直接触发 toggle 事件走 React onToggle 路径。
    // 与同一组件的其他 setState 批量提交（如流式文本/输入更新），使 React 推迟执行
    // state updater，此时合成事件的 currentTarget 已被置空，正是线上报错条件。
    const toggle = () => {
      act(() => {
        fireEvent.change(screen.getByPlaceholderText(/试试「查询标签」/), {
          target: { value: 'test' },
        });
        details.open = !details.open;
        fireEvent(details, new Event('toggle'));
      });
    };

    expect(() => toggle()).not.toThrow();
    expect(details.open).toBe(true);
    expect(() => toggle()).not.toThrow();
    expect(details.open).toBe(false);
  });
});
