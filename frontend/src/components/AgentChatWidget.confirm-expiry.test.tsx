/**
 * 确认卡片过期回归测试：5 分钟令牌过期后显示倒计时/过期提示并禁用确认，不发 confirm 请求。
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentChatWidget } from './AgentChatWidget';

const CONFIRM_TTL_MS = 5 * 60 * 1000;

function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

describe('AgentChatWidget 确认卡片过期倒计时', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T15:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('显示剩余时间，5 分钟后禁用确认且不发送 confirm 请求', async () => {
    const fetchMock = vi.fn(async () => {
      const body = [
        sseEvent('meta', { sessionId: 's1', mock: false, model: 'm', tools: [] }),
        sseEvent('confirm_required', {
          confirmToken: 'tok-1',
          toolCallId: 'call-1',
          name: 'admin_delete_image',
          displayName: '删除图片',
          reason: '删除后不可恢复',
          args: { name: 'a.png' },
          expiresInMs: CONFIRM_TTL_MS,
        }),
        sseEvent('done', { awaitingConfirm: true }),
      ].join('');
      return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <AgentChatWidget />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '管理员助手' }));
    fireEvent.change(screen.getByPlaceholderText(/试试「查询标签」/), {
      target: { value: '删掉图片' },
    });
    const send = document.querySelector<HTMLButtonElement>('.agent-chat-send');
    if (!send) throw new Error('send button not found');
    fireEvent.click(send);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText('需要确认后执行')).toBeTruthy();
    expect(screen.getByText(/剩余/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const confirm = screen.getByRole('button', { name: '确认执行' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);

    await act(async () => {
      vi.advanceTimersByTime(CONFIRM_TTL_MS + 1000);
    });

    expect(screen.getByText(/已过期/)).toBeTruthy();
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 过期后点取消也不应发出 confirm 请求（后端会返回 400）
    fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
