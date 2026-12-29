/**
 * 写工具成功后必须失效 React Query 缓存，否则页面展示的是写操作前的旧数据。
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentChatWidget } from './AgentChatWidget';

function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function makeStream(events: Array<[string, unknown]>): Response {
  const body = events.map(([event, data]) => sseEvent(event, data)).join('');
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function renderWidget() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  render(
    <QueryClientProvider client={queryClient}>
      <AgentChatWidget />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: '管理员助手' }));
  return { queryClient, invalidate };
}

async function sendMessage(text: string) {
  fireEvent.change(screen.getByPlaceholderText(/试试「查询标签」/), { target: { value: text } });
  const send = document.querySelector<HTMLButtonElement>('.agent-chat-send');
  if (!send) throw new Error('send button not found');
  fireEvent.click(send);
}

describe('AgentChatWidget 写操作后失效查询缓存', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('只读工具成功时不触发 invalidateQueries', async () => {
    const { invalidate } = renderWidget();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        makeStream([
          ['meta', { sessionId: 's1', mock: false, model: 'm', tools: [] }],
          [
            'tool_start',
            {
              toolCallId: 'c1',
              name: 'list_tags',
              displayName: '查询标签',
              args: {},
              sideEffect: 'read',
              requireConfirm: false,
            },
          ],
          [
            'tool_result',
            {
              toolCallId: 'c1',
              name: 'list_tags',
              ok: true,
              statusCode: 200,
              result: '[]',
              truncated: false,
            },
          ],
          ['text', { delta: '只读完成' }],
          ['done', { awaitingConfirm: false }],
        ]),
      ),
    );

    await sendMessage('查询标签');
    await waitFor(() => expect(screen.getByText('只读完成')).toBeTruthy());
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('写工具成功触发 invalidateQueries，失败工具不触发', async () => {
    const { invalidate } = renderWidget();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        makeStream([
          ['meta', { sessionId: 's1', mock: false, model: 'm', tools: [] }],
          [
            'tool_start',
            {
              toolCallId: 'c1',
              name: 'list_tags',
              displayName: '查询标签',
              args: {},
              sideEffect: 'read',
              requireConfirm: false,
            },
          ],
          [
            'tool_result',
            {
              toolCallId: 'c1',
              name: 'list_tags',
              ok: true,
              statusCode: 200,
              result: '[]',
              truncated: false,
            },
          ],
          [
            'tool_start',
            {
              toolCallId: 'c2',
              name: 'admin_create_note',
              displayName: '新建文章',
              args: {},
              sideEffect: 'write',
              requireConfirm: true,
            },
          ],
          [
            'tool_result',
            {
              toolCallId: 'c2',
              name: 'admin_create_note',
              ok: true,
              statusCode: 201,
              result: '{}',
              truncated: false,
            },
          ],
          [
            'tool_start',
            {
              toolCallId: 'c3',
              name: 'admin_delete_image',
              displayName: '删除图片',
              args: {},
              sideEffect: 'destructive',
              requireConfirm: true,
            },
          ],
          [
            'tool_result',
            {
              toolCallId: 'c3',
              name: 'admin_delete_image',
              ok: false,
              statusCode: 400,
              result: '非法文件名',
              truncated: false,
            },
          ],
          ['text', { delta: '写操作完成' }],
          ['done', { awaitingConfirm: false }],
        ]),
      ),
    );

    await sendMessage('新建文章并删除图片');
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1));
    expect(invalidate.mock.calls[0]).toEqual([]);
    await waitFor(() => expect(screen.getByText('写操作完成')).toBeTruthy());
  });
});
