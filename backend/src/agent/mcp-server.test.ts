import { describe, expect, it, vi } from 'vitest';
import { type JsonRpcRequest, createMcpHandler } from './mcp-server.js';

const req = (method: string, params?: Record<string, unknown>, id = 1): JsonRpcRequest => ({
  jsonrpc: '2.0',
  id,
  method,
  params,
});

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  return vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String(input);
    return handler(url, init);
  }) as unknown as typeof fetch;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('DSH stdio MCP server', () => {
  it('initialize 协商协议版本并声明 tools 能力', async () => {
    const handle = createMcpHandler({ env: {}, fetchImpl: mockFetch(() => json({})) });
    const res = await handle(req('initialize', { protocolVersion: '2025-11-25' }));
    expect(res?.error).toBeUndefined();
    expect(res?.result).toMatchObject({
      protocolVersion: '2025-11-25',
      capabilities: { tools: { listChanged: true } },
      serverInfo: { name: 'heiqiaoba-local' },
    });
    expect(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
  });

  it('默认只暴露 13 个只读工具，写工具需显式开启', async () => {
    const readOnly = createMcpHandler({ env: {}, fetchImpl: mockFetch(() => json({})) });
    const res = await readOnly(req('tools/list'));
    const tools = (res?.result as { tools: Array<{ name: string; inputSchema: unknown }> }).tools;
    expect(tools).toHaveLength(13);
    expect(tools.some((t) => t.name === 'admin_delete_note')).toBe(false);
    expect(tools.every((t) => t.inputSchema && typeof t.inputSchema === 'object')).toBe(true);

    const writable = createMcpHandler({
      env: { BLOG_MCP_ENABLE_WRITE: 'true' },
      fetchImpl: mockFetch(() => json({})),
    });
    const all = (await writable(req('tools/list')))?.result as { tools: Array<{ name: string }> };
    expect(all.tools).toHaveLength(29);
    expect(all.tools.some((t) => t.name === 'admin_delete_note')).toBe(true);
  });

  it('只读调用透传 Cookie 并调用真实 REST 路由', async () => {
    const fetchImpl = mockFetch((url, init) => {
      expect(url).toBe('http://localhost:3100/api/v1/public-config');
      expect(init?.method).toBe('GET');
      expect((init?.headers as Record<string, string>).Cookie).toBe(
        'better-auth.session_token=abc',
      );
      return json({ commentsEnabled: true });
    });
    const handle = createMcpHandler({
      env: { BLOG_SESSION_COOKIE: 'better-auth.session_token=abc' },
      fetchImpl,
    });
    const res = await handle(req('tools/call', { name: 'get_public_config', arguments: {} }));
    expect(res?.result).toEqual({
      content: [{ type: 'text', text: '{"commentsEnabled":true}' }],
      isError: false,
    });
  });

  it('无 Cookie 时登录一次再调用路径参数工具', async () => {
    const seen: string[] = [];
    const fetchImpl = mockFetch((url, init) => {
      seen.push(url);
      if (url.endsWith('/api/auth/sign-in/email')) {
        expect((init?.headers as Record<string, string>).Origin).toBe('http://localhost:5174');
        return new Response('ok', {
          status: 200,
          headers: { 'set-cookie': 'better-auth.session_token=xyz; Path=/; HttpOnly' },
        });
      }
      expect(url).toBe('http://localhost:3100/api/v1/admin/notes/note_1');
      expect((init?.headers as Record<string, string>).Cookie).toBe(
        'better-auth.session_token=xyz',
      );
      return json({ id: 'note_1' });
    });
    const handle = createMcpHandler({
      env: {
        BLOG_MCP_EMAIL: 'admin@example.com',
        BLOG_MCP_PASSWORD: 'secret',
        CORS_ORIGIN: 'http://localhost:5174',
      },
      fetchImpl,
    });
    const res = await handle(
      req('tools/call', { name: 'admin_get_note', arguments: { id: 'note_1' } }),
    );
    expect(seen).toEqual([
      'http://localhost:3100/api/auth/sign-in/email',
      'http://localhost:3100/api/v1/admin/notes/note_1',
    ]);
    expect((res?.result as { isError: boolean }).isError).toBe(false);
  });

  it('参数非法与上游失败都以 isError 文本返回', async () => {
    const handle = createMcpHandler({
      env: {},
      fetchImpl: mockFetch(() => json({ message: 'not found' }, 404)),
    });
    const badArgs = await handle(
      req('tools/call', { name: 'admin_get_note', arguments: { id: 'bad id!' } }),
    );
    expect((badArgs?.result as { isError: boolean }).isError).toBe(true);

    const missing = await handle(
      req('tools/call', { name: 'get_note_by_slug', arguments: { slug: 'hello' } }),
    );
    expect(missing?.result).toMatchObject({ isError: true });
    expect((missing?.result as { content: Array<{ text: string }> }).content[0]?.text).toContain(
      'HTTP 404',
    );
  });
});
