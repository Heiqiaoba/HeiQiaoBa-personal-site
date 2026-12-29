/**
 * 真实 LLM 多步工具调用回归：每一步发给模型的 messages 必须无重复 tool_call_id，
 * 且 assistant.tool_calls.arguments 携带模型实际传入的参数。
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const sessionByCookie = new Map<
  string,
  { userId: string; sessionId: string; role: 'admin' | 'guest' | 'user' }
>();

vi.mock('../config/env.js', () => ({
  env: {
    NODE_ENV: 'test',
    PORT: 3000,
    HOST: '0.0.0.0',
    CORS_ORIGIN: 'http://localhost:5174',
    DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/app_test',
    DB_POOL_MAX: 10,
    BETTER_AUTH_SECRET: 'ci-secret-at-least-32-chars-long-xxxx',
    BETTER_AUTH_URL: 'http://localhost:3000',
    ADMIN_USER_IDS: '',
    ENABLE_DOCS: false,
    ENABLE_TELEMETRY: true,
    STORAGE_DRIVER: 'local',
    ENABLE_AGENT: true,
    ENABLE_AGENT_LLM: true,
    LLM_BASE_URL: 'https://api.example.com/v1',
    LLM_API_KEY: 'test-key',
    LLM_MODEL: 'test-model',
  },
  isProd: false,
  isTest: true,
}));

vi.mock('../lib/auth.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/auth.js')>();
  (actual.auth.api as { getSession: unknown }).getSession = async (ctx: { headers?: Headers }) => {
    const cookie = (ctx.headers?.get('cookie') ?? '').replace(/^session=/, '');
    const found = sessionByCookie.get(cookie);
    if (!found) return null;
    return {
      session: { id: found.sessionId },
      user: { id: found.userId, role: found.role, banned: false },
    };
  };
  return actual;
});

const { buildApp } = await import('../app.js');

type ChatMessage = {
  role: string;
  content: string | null;
  tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
};

function sse(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\ndata: [DONE]\n\n`;
}

function toolCallDelta(id: string, name: string, args: Record<string, unknown>): string {
  return sse({
    choices: [
      {
        delta: {
          tool_calls: [{ index: 0, id, function: { name, arguments: JSON.stringify(args) } }],
        },
      },
    ],
  });
}

function textDelta(text: string): string {
  return sse({ choices: [{ delta: { content: text } }] });
}

describe('Agent chat 真实模型多步工具调用', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  beforeEach(() => {
    sessionByCookie.clear();
    sessionByCookie.set('admin-session', {
      userId: 'admin-1',
      sessionId: 's1',
      role: 'admin',
    });
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllGlobals();
  });

  it('连续两步工具调用时 messages 无重复 tool_call_id 且带真实参数', async () => {
    const streams = [
      toolCallDelta('call_1', 'list_tags', { page: 1 }),
      toolCallDelta('call_2', 'list_notes', { page: 2, pageSize: 5 }),
      textDelta('已完成两步查询'),
    ];
    let callIndex = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const body = streams[callIndex++] ?? textDelta('');
        return new Response(body, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }),
    );

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/agent/chat',
      headers: { cookie: 'session=admin-session' },
      payload: { kind: 'message', message: '先查标签再查文章' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('已完成两步查询');
    expect(callIndex).toBe(3);

    const fetchMock = vi.mocked(globalThis.fetch);
    const messagesOf = (index: number) =>
      (JSON.parse(String(fetchMock.mock.calls[index]?.[1]?.body)) as { messages: ChatMessage[] })
        .messages;

    const first = messagesOf(0);
    expect(first.at(-1)?.role).toBe('user');

    const second = messagesOf(1);
    const secondAssistantCalls = second.flatMap((m) => m.tool_calls ?? []);
    const secondToolIds = second.filter((m) => m.role === 'tool').map((m) => m.tool_call_id);
    expect(secondAssistantCalls.map((c) => c.id)).toEqual(['call_1']);
    expect(secondAssistantCalls[0]?.function.arguments).toBe('{"page":1}');
    expect(secondToolIds).toEqual(['call_1']);

    const third = messagesOf(2);
    const thirdAssistantCalls = third.flatMap((m) => m.tool_calls ?? []);
    const thirdToolIds = third.filter((m) => m.role === 'tool').map((m) => m.tool_call_id);
    expect(new Set(thirdToolIds).size).toBe(thirdToolIds.length);
    expect(thirdAssistantCalls.map((c) => c.function.arguments)).toEqual([
      '{"page":2,"pageSize":5}',
    ]);
    expect(
      third.some((m) => m.role === 'assistant' && m.content?.includes('[tool:list_tags]')),
    ).toBe(true);
  });
});
