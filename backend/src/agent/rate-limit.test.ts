/**
 * 全局限流 allowList 防护：内部 app.inject 不占用真实用户的 127.0.0.1 配额桶，
 * 外部伪造内部令牌头也不能绕过限流。
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { agentInjectHeaders } from './internal-request.js';

const { buildApp } = await import('../app.js');

describe('Agent 内部调用限流放行', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    app.get('/__rate_limit_probe', async () => ({ ok: true }));
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('配额耗尽后内部令牌仍放行，伪造头被限流', async () => {
    for (let i = 0; i < 100; i++) {
      const res = await app.inject({ method: 'GET', url: '/__rate_limit_probe' });
      expect(res.statusCode).toBe(200);
    }

    const blocked = await app.inject({ method: 'GET', url: '/__rate_limit_probe' });
    expect(blocked.statusCode).toBe(429);

    const forged = await app.inject({
      method: 'GET',
      url: '/__rate_limit_probe',
      headers: { 'x-agent-via': 'agent', 'x-agent-internal-token': 'forged-token' },
    });
    expect(forged.statusCode).toBe(429);

    const internal = await app.inject({
      method: 'GET',
      url: '/__rate_limit_probe',
      headers: agentInjectHeaders(),
    });
    expect(internal.statusCode).toBe(200);
  });
});
