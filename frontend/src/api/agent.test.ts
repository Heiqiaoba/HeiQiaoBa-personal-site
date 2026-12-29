/**
 * SSE 帧解析回归测试：支持 CRLF 分隔符、心跳注释与多行 data 拼接。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AgentEvent, streamAgentChat } from './agent';
import { ApiError, setUnauthorizedHandler } from './client';

function sseResponse(source: string, chunkSize = 7): Response {
  const bytes = new TextEncoder().encode(source);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += chunkSize) {
        controller.enqueue(bytes.slice(i, i + chunkSize));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

async function collect(source: string): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => sseResponse(source)),
  );
  await streamAgentChat({ kind: 'message', message: 'hi' }, (e) => events.push(e));
  return events;
}

describe('streamAgentChat SSE 帧解析', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setUnauthorizedHandler(undefined);
  });

  it('支持 CRLF 分隔符与心跳注释', async () => {
    const source = [
      ': heartbeat\r\n\r\n',
      'event: meta\r\ndata: {"sessionId":"s1","mock":true,"model":"m","tools":[]}\r\n\r\n',
      'event: text\r\ndata: {"delta":"你好"}\r\n\r\n',
    ].join('');
    expect(await collect(source)).toEqual([
      {
        event: 'meta',
        data: { sessionId: 's1', mock: true, model: 'm', tools: [] },
      },
      { event: 'text', data: { delta: '你好' } },
    ]);
  });

  it('支持多行 data 按 SSE 规范以换行拼接后解析', async () => {
    const source = [
      'event: text\r\n',
      'data: {\r\n',
      'data:   "delta": "第一行\\n第二行"\r\n',
      'data: }\r\n',
      '\r\n',
      'event: done\r\ndata: {"awaitingConfirm":false}\r\n\r\n',
    ].join('');
    expect(await collect(source)).toEqual([
      { event: 'text', data: { delta: '第一行\n第二行' } },
      { event: 'done', data: { awaitingConfirm: false } },
    ]);
  });

  it('同时兼容 LF 分隔符与无 event 名的注释帧', async () => {
    const source = ': ping\n\nevent: text\ndata: {"delta":"ok"}\n\n';
    expect(await collect(source)).toEqual([{ event: 'text', data: { delta: 'ok' } }]);
  });

  it('流末尾缺少空行时仍派发最后一帧', async () => {
    const source = 'event: text\r\ndata: {"delta":"末尾"}';
    expect(await collect(source)).toEqual([{ event: 'text', data: { delta: '末尾' } }]);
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

  it('401 响应归一化为 ApiError 并触发 401 处理器', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: { code: 'UNAUTHORIZED', message: '登录已过期' },
              requestId: 'r1',
            }),
            { status: 401 },
          ),
      ),
    );
    const err = await streamAgentChat({ kind: 'message', message: 'hi' }, () => {}).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(401);
    expect(err.code).toBe('UNAUTHORIZED');
    expect(err.requestId).toBe('r1');
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });
});
