/**
 * 管理员 Agent 流式客户端：读取 POST /api/v1/agent/chat 的 SSE 事件流。
 *
 * 使用原生 fetch + ReadableStream，因为 axios 不提供增量 SSE 解码；
 * 凭据同源携带（credentials: include），失败时通知 backendWake 触发后端唤醒流程。
 */
import { ApiError, apiErrorFromResponse } from '@/api/client';
import { backendWake } from '@/lib/backendWake';
import { telemetry } from '@/lib/telemetry';

export type AgentToolSideEffect = 'read' | 'write' | 'destructive';

export type AgentToolInfo = {
  name: string;
  displayName: string;
  sideEffect: AgentToolSideEffect;
  requireConfirm: boolean;
};

export type AgentChatRequest =
  | {
      kind: 'message';
      message: string;
      sessionId?: string;
      /** 客户端生成的消息 ID，后端用于绑定待确认令牌 */
      clientMessageId?: string;
      /** 服务端会话缺失时用于恢复上下文，最多 30 条 */
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    }
  | {
      kind: 'regenerate';
      sessionId: string;
      /** 服务端会话缺失时用于恢复上下文，最多 30 条 */
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    }
  | {
      kind: 'confirm';
      sessionId: string;
      confirmToken: string;
      approved: boolean;
      clientMessageId?: string;
      /** 服务端会话缺失时用于恢复上下文，最多 30 条 */
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    };

export type AgentEvent =
  | {
      event: 'meta';
      data: {
        sessionId: string;
        mock: boolean;
        model: string;
        tools: AgentToolInfo[];
      };
    }
  | { event: 'text'; data: { delta: string } }
  | {
      event: 'tool_start';
      data: {
        toolCallId: string;
        name: string;
        displayName: string;
        args: Record<string, unknown>;
        sideEffect: AgentToolSideEffect;
        requireConfirm: boolean;
        confirmToken?: string;
        confirmReason?: string;
        startedAt?: number;
      };
    }
  | {
      event: 'tool_result';
      data: {
        toolCallId: string;
        name: string;
        ok: boolean;
        statusCode: number;
        result: string;
        truncated: boolean;
        durationMs?: number;
      };
    }
  | {
      event: 'confirm_required';
      data: {
        confirmToken: string;
        toolCallId: string;
        name: string;
        displayName: string;
        reason?: string;
        args: Record<string, unknown>;
        /** 确认令牌剩余有效期（毫秒），避免客户端时钟偏差影响倒计时 */
        expiresInMs?: number;
        clientMessageId?: string;
      };
    }
  | { event: 'done'; data: { awaitingConfirm: boolean; cancelled?: boolean } }
  | { event: 'error'; data: { message: string } };

const EVENT_NAMES = new Set([
  'meta',
  'text',
  'tool_start',
  'tool_result',
  'confirm_required',
  'done',
  'error',
]);

/**
 * 解析单个 SSE 帧：按 SSE 规范忽略注释/空行，多行 data 以 \n 拼接，
 * 行尾兼容 \r\n 与 \n（帧分隔符由调用方正则识别）。
 */
function parseFrame(frame: string): AgentEvent | null {
  let event = 'message';
  const dataLines: string[] = [];
  for (const line of frame.split(/\r\n|\r|\n/)) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'data') dataLines.push(value);
  }
  if (dataLines.length === 0 || !EVENT_NAMES.has(event)) return null;
  try {
    return { event, data: JSON.parse(dataLines.join('\n')) } as AgentEvent;
  } catch {
    return null;
  }
}

export async function streamAgentChat(
  body: AgentChatRequest,
  onEvent: (event: AgentEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch('/api/v1/agent/chat', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    backendWake.notifyApiFailure();
    telemetry.track('api_error', {
      code: 'NETWORK',
      method: 'POST',
      path: '/api/v1/agent/chat',
    });
    throw new ApiError({
      code: 'NETWORK',
      message: '无法连接后端服务，请稍后再试',
    });
  }

  if (!response.ok) {
    throw await apiErrorFromResponse(response, '/api/v1/agent/chat');
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error('当前浏览器不支持流式响应');
  const decoder = new TextDecoder();
  let buffer = '';
  let pendingCR = '';
  const consume = (text: string) => {
    buffer += text.replace(/\r\n|\r/g, '\n');
    let sep = buffer.indexOf('\n\n');
    while (sep !== -1) {
      const parsed = parseFrame(buffer.slice(0, sep));
      if (parsed) onEvent(parsed);
      buffer = buffer.slice(sep + 2);
      sep = buffer.indexOf('\n\n');
    }
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      // 末尾单个 \r 可能是跨分块拆开的 \r\n 前半，留到下一块再归一化
      let chunk = pendingCR + decoder.decode(value, { stream: true });
      pendingCR = '';
      if (chunk.endsWith('\r')) {
        pendingCR = '\r';
        chunk = chunk.slice(0, -1);
      }
      consume(chunk);
    }
    consume(pendingCR);
    // 流末尾未以空行结束的最后一帧也应派发
    if (buffer.trim()) {
      const parsed = parseFrame(buffer);
      if (parsed) onEvent(parsed);
    }
  } finally {
    reader.releaseLock();
  }
}
