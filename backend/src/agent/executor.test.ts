/**
 * 工具层路径安全：禁止 .. 与斜杠穿越，且不得触发实际后端请求。
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeToolCall } from './executor.js';
import { getTool } from './registry.js';

const spec = getTool('admin_delete_image');
if (!spec) throw new Error('admin_delete_image tool not found');

function makeDeps() {
  const inject = vi.fn(async (_opts?: { headers?: Record<string, string> }) => ({
    statusCode: 200,
    body: '{}',
  }));
  const app = { inject } as unknown as FastifyInstance;
  const req = {
    auth: { userId: 'admin-1', role: 'admin' },
    headers: { cookie: 'session=admin-session' },
  } as unknown as FastifyRequest;
  return { app, req, inject };
}

describe('executeToolCall 路径穿越防护', () => {
  for (const name of ['..', '../secret.png', 'a/../b.png', '..%2Fsecret.png']) {
    it(`拒绝非法文件名 ${name}`, async () => {
      const { app, req, inject } = makeDeps();
      const result = await executeToolCall({
        app,
        req,
        spec,
        toolCallId: 'call_1',
        args: { name },
      });
      expect(result.ok).toBe(false);
      expect(result.statusCode).toBe(400);
      expect(inject).not.toHaveBeenCalled();
    });
  }

  it('允许合法文件名', async () => {
    const { app, req, inject } = makeDeps();
    const result = await executeToolCall({
      app,
      req,
      spec,
      toolCallId: 'call_2',
      args: { name: 'cover-2026.png' },
    });
    expect(result.ok).toBe(true);
    expect(inject).toHaveBeenCalledOnce();
    expect(inject.mock.calls[0]?.[0]?.headers?.['x-agent-via']).toBe('agent');
  });
});

describe('executeToolCall 超时定时器清理', () => {
  afterEach(() => vi.useRealTimers());

  it('工具正常返回后不遗留超时定时器', async () => {
    vi.useFakeTimers();
    const { app, req } = makeDeps();
    const result = await executeToolCall({
      app,
      req,
      spec,
      toolCallId: 'call_3',
      args: { name: 'cover-2026.png' },
    });
    expect(result.ok).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
