/**
 * 工具执行器：把模型的工具调用翻译为对 Fastify 内部路由的 app.inject 调用。
 *
 * 关键设计：
 * - 不引入新 service、不直连数据库，完全复用现有 REST 路由的鉴权、校验、日志与审计钩子；
 * - 路径参数由注册表白名单决定，模型只能填参数值，不能改路由或拼查询串；
 * - 结果脱敏 + 截断，避免把敏感字段或超大正文灌进模型上下文。
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { hasPermission } from '../services/rbac.service.js';
import { agentInjectHeaders } from './internal-request.js';
import { SAFE_SEGMENT, type ToolSpec } from './registry.js';

export type ToolExecutionResult = {
  toolCallId: string;
  name: string;
  ok: boolean;
  statusCode: number;
  /** 已脱敏、截断，供模型读取与前端展示的结果文本 */
  result: string;
  truncated: boolean;
};

const SENSITIVE_KEY = /cookie|token|secret|password|apikey|authorization/i;

function redact(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[nested]';
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : redact(item, depth + 1);
    }
    return out;
  }
  return value;
}

const FORBIDDEN_PATH_VALUE = /[\\/]|\.\./;

/** 将工具参数拆成路径参数、查询参数与请求体 */
function splitArgs(spec: ToolSpec, args: Record<string, unknown>) {
  const placeholders = [...spec.path.matchAll(/:([a-zA-Z0-9_]+)/g)]
    .map((m) => m[1])
    .filter((key): key is string => Boolean(key));
  const pathValues: Record<string, string> = {};
  for (const key of placeholders) {
    const value = args[key];
    if (
      typeof value !== 'string' ||
      !SAFE_SEGMENT.test(value) ||
      FORBIDDEN_PATH_VALUE.test(value)
    ) {
      throw new Error(`参数 ${key} 非法`);
    }
    pathValues[key] = encodeURIComponent(value);
  }
  const url = spec.path.replace(/:([a-zA-Z0-9_]+)/g, (_, key: string) => pathValues[key] ?? '');
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (!placeholders.includes(key) && value !== undefined) rest[key] = value;
  }
  return { url, rest };
}

export async function executeToolCall(input: {
  app: FastifyInstance;
  req: FastifyRequest;
  spec: ToolSpec;
  toolCallId: string;
  args: Record<string, unknown>;
}): Promise<ToolExecutionResult> {
  const { app, req, spec, toolCallId, args } = input;
  const parsed = spec.args.safeParse(args);
  if (!parsed.success) {
    return {
      toolCallId,
      name: spec.name,
      ok: false,
      statusCode: 400,
      result: `参数校验失败：${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      truncated: false,
    };
  }

  // 纵深防御：即使工具清单被绕过也要再校验一次权限
  if (spec.permission) {
    const allowed =
      req.auth?.role === 'admin' || (await hasPermission(req.auth?.userId, spec.permission));
    if (!allowed) {
      return {
        toolCallId,
        name: spec.name,
        ok: false,
        statusCode: 403,
        result: `缺少权限：${spec.permission}`,
        truncated: false,
      };
    }
  }

  let url: string;
  let rest: Record<string, unknown>;
  try {
    ({ url, rest } = splitArgs(spec, parsed.data as Record<string, unknown>));
  } catch (err) {
    return {
      toolCallId,
      name: spec.name,
      ok: false,
      statusCode: 400,
      result: err instanceof Error ? err.message : '非法参数',
      truncated: false,
    };
  }

  const headers: Record<string, string> = {};
  if (req.headers.cookie) headers.cookie = req.headers.cookie;
  if (typeof req.headers['user-agent'] === 'string')
    headers['user-agent'] = req.headers['user-agent'];
  // 注入进程内随机令牌，审计钩子据此识别 Agent 工具发起的请求并写入 via: agent
  Object.assign(headers, agentInjectHeaders());

  let response: Awaited<ReturnType<FastifyInstance['inject']>>;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    response = await Promise.race([
      app.inject({
        method: spec.method,
        url,
        headers,
        query:
          spec.method === 'GET' && Object.keys(rest).length > 0
            ? (rest as Record<string, string>)
            : undefined,
        payload:
          spec.method !== 'GET' && Object.keys(rest).length > 0 ? (rest as object) : undefined,
      }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('工具执行超时')), spec.timeoutMs);
      }),
    ]);
  } catch (err) {
    return {
      toolCallId,
      name: spec.name,
      ok: false,
      statusCode: 504,
      result: err instanceof Error ? err.message : '工具执行失败',
      truncated: false,
    };
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }

  let bodyText = response.body || '';
  try {
    bodyText = JSON.stringify(redact(JSON.parse(bodyText) as unknown), null, 2);
  } catch {
    bodyText = bodyText.slice(0, 1000);
  }

  const ok = response.statusCode < 400;
  const truncated = bodyText.length > spec.maxResponseChars;
  if (truncated) bodyText = `${bodyText.slice(0, spec.maxResponseChars)}\n…（结果已截断）`;

  return {
    toolCallId,
    name: spec.name,
    ok,
    statusCode: response.statusCode,
    result: ok ? bodyText : `HTTP ${response.statusCode}：${bodyText}`,
    truncated,
  };
}
