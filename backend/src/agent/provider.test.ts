/**
 * 上游 LLM SSE 解析：按 SSE 规范支持 CRLF 行尾与单个事件内的多行 data 拼接。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/env.js', () => ({
  env: {
    ENABLE_AGENT_LLM: true,
    LLM_API_KEY: 'test-key',
    LLM_BASE_URL: 'https://llm.example/v1',
    LLM_MODEL: 'test-model',
  },
}));

const { runModelStep } = await import('./provider.js');

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

describe('runModelStep 上游 SSE 解析', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('支持 CRLF 行尾与多行 data 帧拼接', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        sseResponse([
          'event: message\r\ndata: {"choices":[{"delta":{"content":"你好"}}]}\r\n\r\n',
          'data: {\r\ndata:   "choices": [{"delta": {"content": "世界"}}]\r\ndata: }\r\n\r\n',
          'data: [DONE]\n\n',
        ]),
      ),
    );
    const deltas: string[] = [];
    const result = await runModelStep({
      userMessage: 'hi',
      history: [],
      observations: [],
      tools: [],
      onText: (delta) => deltas.push(delta),
    });
    expect(result.mock).toBe(false);
    expect(result.text).toBe('你好世界');
    expect(deltas).toEqual(['你好', '世界']);
  });

  it('支持 CR 行尾与跨分块拆开的 CRLF', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        sseResponse([
          'event: message\rdata: {"choices":[{"delta":{"content":"A"}}]}\r\r',
          'event: message\r\ndata: {"choices":[{"delta":{"content":"B"}}]}\r\n\r\n',
          'data: [DONE]\n\n',
        ]),
      ),
    );
    const deltas: string[] = [];
    const result = await runModelStep({
      userMessage: 'hi',
      history: [],
      observations: [],
      tools: [],
      onText: (delta) => deltas.push(delta),
    });
    expect(result.text).toBe('AB');
    expect(deltas).toEqual(['A', 'B']);
  });
});
