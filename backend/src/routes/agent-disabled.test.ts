/**
 * ENABLE_AGENT=false 时不得注册 Agent 路由（设计文档 I7 可一键关闭）。
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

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
    ENABLE_AGENT: false,
    ENABLE_AGENT_LLM: true,
    LLM_BASE_URL: 'https://api.deepseek.com/v1',
    LLM_MODEL: 'deepseek-chat',
  },
  isProd: false,
  isTest: true,
}));

const { buildApp } = await import('../app.js');

describe('ENABLE_AGENT=false', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('不注册 /api/v1/agent/chat 路由', async () => {
    expect(app.hasRoute({ method: 'POST', url: '/api/v1/agent/chat' })).toBe(false);
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/agent/chat',
      payload: { kind: 'message', message: '查询标签' },
    });
    expect(res.statusCode).toBe(404);
  });
});
