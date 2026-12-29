/**
 * Agent 内部请求标记：进程内随机令牌不可被外部伪造，避免审计 via: agent 被污染。
 */
import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import { agentInjectHeaders, isAgentInjected } from './internal-request.js';

function reqWithHeaders(headers: Record<string, string | undefined>) {
  return { headers } as unknown as FastifyRequest;
}

describe('Agent 内部请求标记', () => {
  it('executor 注入的令牌通过校验，伪造的 x-agent-via 不通过', () => {
    const injected = agentInjectHeaders();
    expect(injected['x-agent-via']).toBe('agent');
    expect(isAgentInjected(reqWithHeaders(injected))).toBe(true);
    expect(isAgentInjected(reqWithHeaders({ 'x-agent-via': 'agent' }))).toBe(false);
    expect(isAgentInjected(reqWithHeaders({ 'x-agent-internal-token': 'wrong' }))).toBe(false);
  });
});
