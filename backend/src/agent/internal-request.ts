/**
 * Agent 内部工具调用标记：每进程随机令牌，防止外部客户端伪造 x-agent-via 污染审计来源。
 * 仅由 executor 注入内部 app.inject 调用，rbac / upload 的审计钩子校验同一令牌。
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';

const INTERNAL_HEADER = 'x-agent-internal-token';
const INTERNAL_TOKEN = randomBytes(32).toString('hex');

export function agentInjectHeaders(): Record<string, string> {
  return { 'x-agent-via': 'agent', [INTERNAL_HEADER]: INTERNAL_TOKEN };
}

export function isAgentInjected(req: FastifyRequest): boolean {
  const raw = req.headers[INTERNAL_HEADER];
  if (typeof raw !== 'string') return false;
  const provided = Buffer.from(raw);
  const expected = Buffer.from(INTERNAL_TOKEN);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/** 供审计调用方展开的 detail 片段，避免各处重复三元判断 */
export function agentViaDetail(req: FastifyRequest): { via?: 'agent' } {
  return isAgentInjected(req) ? { via: 'agent' } : {};
}
