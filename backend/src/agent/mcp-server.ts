/**
 * 本地 DSH MCP 服务器（stdio）：把 backend/src/agent/registry.ts 的真实 API 工具
 * 暴露给 DSH 客户端，让 DSH 用自己的模型与工具列表测试站点，不经过网站浮窗的 mock。
 *
 * 安全边界：
 * - 默认只开放 13 个只读工具；BLOG_MCP_ENABLE_WRITE=true 才开放 16 个写/删除工具。
 * - 所有调用都打到 BLOG_MCP_BASE_URL（默认 http://localhost:3100）的真实 REST 路由，
 *   沿用 Fastify 的权限守卫与审计钩子；绝不直连数据库。
 * - 管理员会话从 backend/.env 的 BLOG_MCP_EMAIL/BLOG_MCP_PASSWORD 登录取得，
 *   或直接用 BLOG_SESSION_COOKIE，密钥不写进 DSH profile 配置。
 */
import 'dotenv/config';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { TOOL_REGISTRY, type ToolSpec, toModelTools } from './registry.js';

const SUPPORTED_PROTOCOL_VERSIONS = [
  '2026-07-28',
  '2025-11-25',
  '2025-06-18',
  '2024-11-05',
] as const;

const FALLBACK_PROTOCOL_VERSION = '2025-11-25';

export type JsonRpcRequest = {
  jsonrpc: '2.0';
  id?: number | string;
  method: string;
  params?: Record<string, unknown>;
};

export type JsonRpcResponse = {
  jsonrpc: '2.0';
  id: number | string;
  result?: unknown;
  error?: { code: number; message: string };
};

export type McpHandlerDeps = {
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  baseUrl?: string;
  /** 握手后通知客户端刷新按需工具目录（写权限开关变更时可自动生效） */
  notifyToolsListChanged?: () => void;
};

function toolError(message: string): {
  content: Array<{ type: 'text'; text: string }>;
  isError: true;
} {
  return { content: [{ type: 'text', text: message }], isError: true };
}

function buildRequest(
  spec: ToolSpec,
  args: Record<string, unknown>,
  baseUrl: string,
): { url: string; method: string; body?: string } {
  let path: string = spec.path;
  const pathParams: Record<string, unknown> = {};
  for (const match of path.matchAll(/:([a-zA-Z][a-zA-Z0-9_]*)/g)) {
    const key = match[1];
    if (key && key in args) {
      pathParams[key] = args[key];
      path = path.replace(`:${key}`, encodeURIComponent(String(args[key])));
    }
  }

  const rest = Object.fromEntries(Object.entries(args).filter(([key]) => !(key in pathParams)));
  const hasBody = spec.method !== 'GET' && Object.keys(rest).length > 0;
  let url = `${baseUrl.replace(/\/$/, '')}${path}`;
  if (spec.method === 'GET' && Object.keys(rest).length > 0) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(rest)) {
      if (value === undefined || value === null) continue;
      query.set(key, typeof value === 'string' ? value : JSON.stringify(value));
    }
    const qs = query.toString();
    if (qs) url += `?${qs}`;
  }
  return { url, method: spec.method, body: hasBody ? JSON.stringify(rest) : undefined };
}

/** 构造可单测的 JSON-RPC 处理器；返回 null 表示无需回复的通知 */
export function createMcpHandler(deps: McpHandlerDeps = {}) {
  const { notifyToolsListChanged } = deps;
  const env = deps.env ?? process.env;
  const doFetch = deps.fetchImpl ?? fetch;
  const baseUrl = deps.baseUrl ?? env.BLOG_MCP_BASE_URL ?? 'http://localhost:3100';
  const allowWrite = env.BLOG_MCP_ENABLE_WRITE === 'true';
  const specs = TOOL_REGISTRY.filter((spec) => allowWrite || spec.sideEffect === 'read');
  const byName = new Map(specs.map((spec) => [spec.name, spec]));
  const modelTools = toModelTools(specs);

  const cookieHeader = env.BLOG_SESSION_COOKIE?.trim() ?? '';
  let loggedInCookie = '';

  async function login(): Promise<string> {
    const email = env.BLOG_MCP_EMAIL;
    const password = env.BLOG_MCP_PASSWORD;
    if (!email || !password) {
      throw new Error(
        '未配置管理员凭据：请在 backend/.env 设置 BLOG_MCP_EMAIL 与 BLOG_MCP_PASSWORD（或 BLOG_SESSION_COOKIE）',
      );
    }
    const response = await doFetch(`${baseUrl.replace(/\/$/, '')}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // Better Auth 的 trustedOrigins 校验 Origin；本地默认与前端同源
        Origin: env.CORS_ORIGIN ?? baseUrl,
      },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      throw new Error(
        `管理员登录失败（HTTP ${response.status}），请检查 BLOG_MCP_EMAIL / BLOG_MCP_PASSWORD`,
      );
    }
    const setCookies = response.headers.getSetCookie?.() ?? [];
    const cookie = setCookies
      .map((item) => item.split(';')[0]?.trim() ?? '')
      .filter(Boolean)
      .join('; ');
    if (!cookie) throw new Error('登录响应缺少 Set-Cookie');
    loggedInCookie = cookie;
    return cookie;
  }

  async function callTool(name: string, rawArgs: unknown) {
    const spec = byName.get(name);
    if (!spec) return toolError(`未知工具：${name}（当前模式仅开放 ${specs.length} 个工具）`);
    const argsObject =
      rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
        ? (rawArgs as Record<string, unknown>)
        : {};
    const parsed = spec.args.safeParse(argsObject);
    if (!parsed.success) {
      return toolError(`参数校验失败：${z.prettifyError(parsed.error)}`);
    }

    const req = buildRequest(spec, parsed.data as Record<string, unknown>, baseUrl);
    let cookie = cookieHeader || loggedInCookie;
    if (!cookie && spec.permission) {
      try {
        cookie = await login();
      } catch (err) {
        return toolError(err instanceof Error ? err.message : String(err));
      }
    }

    const execute = async (sessionCookie: string) => {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (sessionCookie) headers.Cookie = sessionCookie;
      if (req.body) headers['Content-Type'] = 'application/json';
      return doFetch(req.url, {
        method: req.method,
        headers,
        body: req.body,
        signal: AbortSignal.timeout(spec.timeoutMs),
      });
    };

    try {
      let response = await execute(cookie);
      if (response.status === 401 && !cookieHeader && loggedInCookie) {
        loggedInCookie = '';
        cookie = await login();
        response = await execute(cookie);
      }
      const text = await response.text();
      const trimmed =
        text.length > spec.maxResponseChars ? `${text.slice(0, spec.maxResponseChars)}…` : text;
      const payload = response.ok
        ? trimmed || '(空响应)'
        : `HTTP ${response.status}：${trimmed || response.statusText}`;
      return { content: [{ type: 'text' as const, text: payload }], isError: !response.ok };
    } catch (err) {
      return toolError(`调用失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return async function handleRequest(request: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const id = request.id ?? 0;
    if (request.method.startsWith('notifications/')) {
      if (request.method === 'notifications/initialized' && notifyToolsListChanged) {
        // 握手完成后通知客户端重拉按需工具目录（写权限开关变更时自动生效）
        setImmediate(() => notifyToolsListChanged());
        const timer = setTimeout(() => notifyToolsListChanged(), 1500);
        timer.unref?.();
      }
      return null;
    }

    if (request.method === 'initialize') {
      const requested = request.params?.protocolVersion;
      const protocolVersion =
        typeof requested === 'string' &&
        (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
          ? requested
          : FALLBACK_PROTOCOL_VERSION;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: 'heiqiaoba-local', version: '0.1.0' },
        },
      };
    }

    if (request.method === 'ping') return { jsonrpc: '2.0', id, result: {} };

    if (request.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: modelTools.map((tool) => ({
            name: tool.name,
            description: byName.get(tool.name)?.requireConfirm
              ? `${tool.description}（写操作，需用户确认）`
              : tool.description,
            inputSchema: tool.parameters,
          })),
        },
      };
    }

    if (request.method === 'tools/call') {
      const params = request.params ?? {};
      const name = params.name;
      if (typeof name !== 'string') {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'tools/call 缺少 name' } };
      }
      return { jsonrpc: '2.0', id, result: await callTool(name, params.arguments) };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `不支持的方法：${request.method}` },
    };
  };
}

function main(): void {
  let queue: Promise<void> = Promise.resolve();
  const emit = (message: unknown) => {
    process.stdout.write(`${JSON.stringify(message)}\n`);
  };
  const notifyToolsListChanged = () => {
    queue = queue.then(() => {
      emit({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    });
  };
  const handleRequest = createMcpHandler({ notifyToolsListChanged });

  process.stdout.on('error', () => process.exit(0));
  process.stdin.setEncoding('utf8');
  let buffer = '';
  process.stdin.on('data', (chunk: string) => {
    buffer += chunk;
    for (;;) {
      const newline = buffer.indexOf('\n');
      if (newline < 0) break;
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      queue = queue.then(async () => {
        let request: JsonRpcRequest;
        try {
          request = JSON.parse(line) as JsonRpcRequest;
        } catch {
          return;
        }
        const response = await handleRequest(request);
        if (response) emit(response);
      });
    }
  });
  process.stdin.on('end', () => {
    void queue.then(() => process.exit(0));
  });
}

// 仅作为 stdio 子进程直接启动时跑事件循环，被测试 import 时不启动
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
