/**
 * 管理员 Agent 演示会话路由（SSE 流式协议）。
 *
 * POST /api/v1/agent/chat
 *   { kind: 'message', message: string, sessionId?: string }
 *   { kind: 'regenerate', sessionId: string }
 *   { kind: 'confirm', sessionId: string, confirmToken: string, approved: boolean }
 *
 * 事件流：meta / text / tool_start / tool_result / confirm_required / done / error
 * tool_start 带 startedAt、tool_result 带 durationMs，便于前端展示工具耗时。
 * 会话与待确认令牌仅存内存（会话 24h TTL）；客户端会携带历史摘要，进程重启或过期后可由前端重新注入以续聊。
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { type PendingConfirm, createAgentConversation } from '../agent/conversation.js';
import { type ToolExecutionResult, executeToolCall } from '../agent/executor.js';
import {
  type HistoryMessage,
  type ToolObservation,
  isRealLlmEnabled,
  runModelStep,
} from '../agent/provider.js';
import { getTool, toModelTools, toolsForUser } from '../agent/registry.js';
import { getAuth, requireAdmin } from '../lib/context.js';
import { Errors } from '../lib/errors.js';
import { hasPermission } from '../services/rbac.service.js';

const historySchema = z
  .array(
    z.object({
      role: z.enum(['user', 'assistant']),
      content: z.string().min(1).max(4000),
    }),
  )
  .max(30)
  .optional();

const chatBodySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('message'),
    message: z.string().min(1).max(2000),
    sessionId: z.string().uuid().optional(),
    clientMessageId: z.string().max(100).optional(),
    /** 客户端保存的对话历史，仅在服务端会话缺失时用于恢复上下文 */
    history: historySchema,
  }),
  z.object({
    kind: z.literal('regenerate'),
    sessionId: z.string().uuid(),
    history: historySchema,
  }),
  z.object({
    kind: z.literal('confirm'),
    sessionId: z.string().uuid(),
    confirmToken: z.string().min(8).max(1024),
    clientMessageId: z.string().max(100).optional(),
    /** 服务端会话缺失时用于恢复上下文，最多 30 条 */
    history: historySchema,
    approved: z.boolean(),
  }),
]);

type ChatBody = z.infer<typeof chatBodySchema>;

const MAX_STEPS = 4;

type Sse = {
  send(event: string, data: unknown): void;
  end(): void;
  readonly ended: boolean;
};

function createSse(reply: FastifyReply): Sse {
  reply.hijack();
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  reply.raw.flushHeaders();
  let ended = false;
  // 15s 心跳：防止 Render / Cloudflare Worker 等中间层因空闲而掐断长流
  const heartbeat = setInterval(() => {
    if (ended || reply.raw.destroyed) return;
    reply.raw.write(': ping\n\n');
  }, 15_000);
  heartbeat.unref?.();
  const cleanup = () => clearInterval(heartbeat);
  reply.raw.on('close', cleanup);
  return {
    send(event: string, data: unknown) {
      if (ended || reply.raw.destroyed) return;
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    end() {
      if (ended) return;
      ended = true;
      cleanup();
      if (!reply.raw.destroyed) reply.raw.end();
    },
    get ended() {
      return ended;
    },
  };
}

function emitText(sse: Sse, text: string) {
  // 分块发送，让前端有逐字输出体验；无需人为延迟
  for (let i = 0; i < text.length; i += 24) {
    sse.send('text', { delta: text.slice(i, i + 24) });
  }
}

function toolStartEvent(
  callId: string,
  toolName: string,
  args: Record<string, unknown>,
  toolStarts: Map<string, number>,
  confirm?: { token: string; reason?: string },
) {
  const spec = getTool(toolName);
  const startedAt = Date.now();
  toolStarts.set(callId, startedAt);
  return {
    toolCallId: callId,
    name: toolName,
    displayName: spec?.displayName ?? toolName,
    args,
    sideEffect: spec?.sideEffect ?? 'read',
    requireConfirm: Boolean(confirm),
    confirmToken: confirm?.token,
    confirmReason: confirm?.reason,
    startedAt,
  };
}

function toolResultEvent(exec: ToolExecutionResult, toolStarts: Map<string, number>) {
  const startedAt = toolStarts.get(exec.toolCallId);
  toolStarts.delete(exec.toolCallId);
  return {
    toolCallId: exec.toolCallId,
    name: exec.name,
    ok: exec.ok,
    statusCode: exec.statusCode,
    result: exec.result,
    truncated: exec.truncated,
    durationMs: startedAt === undefined ? undefined : Math.max(0, Date.now() - startedAt),
  };
}

export async function agentRoutes(app: FastifyInstance) {
  // 每个 Fastify 实例独享会话与确认台账，避免测试间共享模块级单例
  const conversation = createAgentConversation();
  app.post(
    '/api/v1/agent/chat',
    {
      preHandler: [requireAdmin],
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      bodyLimit: 8192,
    },
    async (req, reply) => {
      const parsed = chatBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw Errors.badRequest('请求参数不合法', parsed.error.issues);
      }
      const body: ChatBody = parsed.data;
      const auth = getAuth(req);
      const specs = await toolsForUser(auth, hasPermission);
      const modelTools = toModelTools(specs);
      // 确认类请求在开启 SSE 前完成校验，错误仍由全局 errorHandler 返回 JSON
      const incomingHistory = 'history' in body ? body.history : undefined;
      const begun = conversation.beginTurn({
        userId: auth.userId,
        sessionId: body.sessionId,
        kind: body.kind,
        history: incomingHistory,
      });
      if (!begun.ok) {
        throw Errors.badRequest(
          begun.reason === 'session_conflict'
            ? '会话不存在或无权访问，请重新开始对话'
            : '会话不存在或已过期，请重新开始对话',
        );
      }
      const { session, resumed } = begun;
      const sessionId = session.id;
      let pending: PendingConfirm | undefined;
      if (body.kind === 'confirm') {
        const consumed = conversation.consumeConfirm({
          userId: auth.userId,
          sessionId,
          confirmToken: body.confirmToken,
          clientMessageId: body.clientMessageId,
        });
        if (!consumed.ok) throw Errors.badRequest('确认令牌无效或已过期');
        pending = consumed.pending;
      }
      const mock = !isRealLlmEnabled();
      const model = mock ? 'mock-model' : (process.env.LLM_MODEL ?? 'deepseek-chat');
      const sse = createSse(reply);
      const abortController = new AbortController();
      const toolStarts = new Map<string, number>();
      req.raw.on('close', () => {
        if (!sse.ended) abortController.abort();
      });

      sse.send('meta', {
        sessionId,
        resumed,
        mock,
        model,
        tools: specs.map((s) => ({
          name: s.name,
          displayName: s.displayName,
          sideEffect: s.sideEffect,
          requireConfirm: s.requireConfirm,
        })),
      });

      // 只保留当前步骤的观察回放给模型，避免跨步重复 tool_call_id；
      // 此前步骤的观察摘要已写入 session.history
      let observations: ToolObservation[] = [];
      let awaitingConfirm = false;
      let userMessage = body.kind === 'message' ? body.message : '';

      try {
        // ---- 确认回合：先执行被确认的工具，再交由模型总结 ----
        if (body.kind === 'confirm' && pending) {
          const spec = getTool(pending.toolName);
          if (spec && body.approved) {
            sse.send(
              'tool_start',
              toolStartEvent(pending.toolCallId, pending.toolName, pending.args, toolStarts),
            );
            const exec = await executeToolCall({
              app,
              req,
              spec,
              toolCallId: pending.toolCallId,
              args: pending.args,
            });
            sse.send('tool_result', toolResultEvent(exec, toolStarts));
            observations.push({
              toolCallId: exec.toolCallId,
              name: exec.name,
              arguments: pending.args,
              result: exec.result,
              ok: exec.ok,
            });
            conversation.appendHistory(session, [
              {
                role: 'assistant',
                content: `[tool:${exec.name}] ${exec.ok ? 'ok' : 'error'} ${exec.result.slice(0, 300)}`,
              },
            ]);
          }
          if (!body.approved) {
            emitText(sse, '已取消该操作，未对站点数据做任何修改。');
            sse.send('done', { awaitingConfirm: false, cancelled: true });
            sse.end();
            return;
          }
        } else if (body.kind === 'message') {
          conversation.appendHistory(session, [{ role: 'user', content: body.message }]);
        } else if (body.kind === 'regenerate') {
          // 回退上一轮助手的最终回复与工具摘要，避免重复回答或沿用陈旧观察；保留用户提问
          userMessage = conversation.rollbackAssistantHistory(session);
        }

        // ---- 模型循环：最多 MAX_STEPS 步，遇到需确认工具立即挂起 ----
        for (let step = 0; step < MAX_STEPS; step++) {
          const stepObservations = observations;
          observations = [];
          const stepResult = await runModelStep({
            userMessage,
            history: session.history,
            observations: stepObservations,
            tools: modelTools,
            signal: abortController.signal,
            onText: (delta) => sse.send('text', { delta }),
          });

          if (stepResult.text && !stepResult.streamed) {
            emitText(sse, stepResult.text);
          }
          if (stepResult.text) {
            conversation.appendHistory(session, [{ role: 'assistant', content: stepResult.text }]);
          }

          if (stepResult.toolCalls.length === 0) break;

          const seenToolCallIds = new Set<string>();
          for (const call of stepResult.toolCalls) {
            if (seenToolCallIds.has(call.id)) continue;
            seenToolCallIds.add(call.id);
            const spec = getTool(call.name);
            if (!spec) {
              sse.send('tool_result', {
                toolCallId: call.id,
                name: call.name,
                ok: false,
                statusCode: 400,
                result: `未知工具：${call.name}`,
                truncated: false,
              });
              continue;
            }
            if (spec.requireConfirm) {
              const issued = conversation.issueConfirm({
                userId: auth.userId,
                sessionId,
                toolCallId: call.id,
                toolName: call.name,
                args: call.args,
                clientMessageId: body.kind === 'message' ? body.clientMessageId : undefined,
              });
              sse.send(
                'tool_start',
                toolStartEvent(call.id, call.name, call.args, toolStarts, {
                  token: issued.token,
                  reason: spec.confirmReason,
                }),
              );
              sse.send('confirm_required', {
                confirmToken: issued.token,
                toolCallId: call.id,
                name: call.name,
                displayName: spec.displayName,
                reason: spec.confirmReason,
                args: call.args,
                // 下发剩余有效期而非固定 TTL，避免客户端倒计时与服务端 exp 不一致
                expiresInMs: issued.expiresInMs,
                clientMessageId: body.kind === 'message' ? body.clientMessageId : undefined,
              });
              awaitingConfirm = true;
              break;
            }
            sse.send('tool_start', toolStartEvent(call.id, call.name, call.args, toolStarts));
            const exec = await executeToolCall({
              app,
              req,
              spec,
              toolCallId: call.id,
              args: call.args,
            });
            sse.send('tool_result', toolResultEvent(exec, toolStarts));
            observations.push({
              toolCallId: exec.toolCallId,
              name: exec.name,
              arguments: call.args,
              result: exec.result,
              ok: exec.ok,
            });
          }

          if (awaitingConfirm) break;
          if (observations.length === 0) break;
          conversation.appendHistory(session, [
            {
              role: 'assistant',
              content: observations
                .map((o) => `[tool:${o.name}] ${o.ok ? 'ok' : 'error'} ${o.result.slice(0, 300)}`)
                .join('\n'),
            },
          ]);
        }
      } catch (err) {
        sse.send('error', { message: err instanceof Error ? err.message : '处理失败，请稍后重试' });
      } finally {
        toolStarts.clear();
        sse.send('done', { awaitingConfirm });
        sse.end();
      }
    },
  );
}
