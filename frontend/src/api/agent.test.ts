/** Agent SSE 客户端测试：覆盖分块解码、事件派发与错误提示 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AgentEvent, streamAgentChat } from './agent';

const sse = (events: Array<{ event: string; data: unknown }>) =>
  events.map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`).join('');

function mockFetchStream(body: string, status = 200) {
  const encoder = new TextEncoder();
  const chunks = [
    body.slice(0, Math.floor(body.length / 2)),
    body.slice(Math.floor(body.length / 2)),
  ];
  let i = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[i++];
      if (chunk !== undefined) controller.enqueue(encoder.encode(chunk));
      else controller.close();
    },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(stream, { status, headers: { 'Content-Type': 'text/event-stream' } }),
    ),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('streamAgentChat', () => {
  it('按分块解码 SSE 并依次派发事件', async () => {
    const payload = sse([
      { event: 'meta', data: { sessionId: 's1', mock: true, model: 'mock-model', tools: [] } },
      { event: 'text', data: { delta: '你好' } },
      { event: 'done', data: { awaitingConfirm: false } },
    ]);
    mockFetchStream(payload);
    const received: AgentEvent[] = [];
    await streamAgentChat({ kind: 'message', message: 'hi' }, (e) => received.push(e));
    expect(received.map((e) => e.event)).toEqual(['meta', 'text', 'done']);
    expect(received[1]).toEqual({ event: 'text', data: { delta: '你好' } });
  });

  it('非 2xx 响应转为可读错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { message: 'Admin access required' } }), {
            status: 403,
          }),
      ),
    );
    await expect(streamAgentChat({ kind: 'message', message: 'hi' }, () => {})).rejects.toThrow(
      'Admin access required',
    );
  });
});
