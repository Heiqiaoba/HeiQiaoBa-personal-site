/**
 * LLM 适配层真流式测试：验证 OpenAI 兼容 SSE delta 解析、文本增量回调与工具调用分片拼接。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/env.js', () => ({
  env: {
    ENABLE_AGENT_LLM: true,
    LLM_API_KEY: 'test-key',
    LLM_BASE_URL: 'https://api.example.com/v1',
    LLM_MODEL: 'test-model',
  },
}));

const { runModelStep } = await import('./provider.js');

function streamResponse(lines: string[]) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const line of lines) controller.enqueue(encoder.encode(line));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

const sse = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;

afterEach(() => vi.unstubAllGlobals());

describe('runModelStep streaming', () => {
  it('逐 delta 回调文本并拼接分片工具调用', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      streamResponse([
        sse({ choices: [{ delta: { content: '你好，' } }] }),
        sse({
          choices: [
            {
              delta: {
                content: '正在查询',
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_1',
                    function: { name: 'list_tags', arguments: '{"page":' },
                  },
                ],
              },
            },
          ],
        }),
        sse({
          choices: [
            {
              delta: {
                content: '标签',
                tool_calls: [{ index: 0, function: { arguments: '1}' } }],
              },
            },
          ],
        }),
        'data: [DONE]\n\n',
      ]),
    );
    vi.stubGlobal('fetch', fetchMock);

    const deltas: string[] = [];
    const result = await runModelStep({
      userMessage: '查询标签',
      history: [{ role: 'user', content: '查询标签' }],
      observations: [],
      tools: [{ name: 'list_tags', description: 'list tags', parameters: {} }],
      onText: (delta) => deltas.push(delta),
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(vi.mocked(fetchMock).mock.calls[0]?.[1]?.body)) as {
      stream: boolean;
    };
    expect(body.stream).toBe(true);
    expect(deltas).toEqual(['你好，', '正在查询', '标签']);
    expect(result.text).toBe('你好，正在查询标签');
    expect(result.streamed).toBe(true);
    expect(result.mock).toBe(false);
    expect(result.toolCalls).toEqual([{ id: 'call_1', name: 'list_tags', args: { page: 1 } }]);
  });
});
