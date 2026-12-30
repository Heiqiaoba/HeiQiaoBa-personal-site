import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError, flattenError } from 'zod';
/**
 * 全局错误处理中间件：把所有异常归一成共享契约的 ErrorResponse 响应。
 *
 * 依赖 lib/errors 识别 AppError、Zod 处理参数校验错误、config/logger 所在的
 * req.log 记录未知错误；由 app.ts 通过 setErrorHandler 注册。
 * 分层策略：已知业务错误按自身状态码/code 返回；ZodError 统一 400；
 * 未知错误只记录服务端日志并返回泛化 500，避免向客户端泄露内部细节。
 */
import type { ErrorResponse } from '../contract.js';
import { AppError } from '../lib/errors.js';

/**
 * Fastify 全局错误处理器：按错误类型分派响应，所有分支都附带 requestId 便于追踪。
 * 未知异常只在服务端记录完整堆栈，客户端永远收到相同的泛化消息。
 */
export function errorHandler(_error: FastifyError, req: FastifyRequest, reply: FastifyReply) {
  const error = _error as Error;
  const requestId = req.id;

  if (error instanceof AppError) {
    const body: ErrorResponse = {
      error: { code: error.code, message: error.message, details: error.details },
      requestId,
    };
    return reply.status(error.statusCode).send(body);
  }

  if (error instanceof ZodError) {
    const body: ErrorResponse = {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request',
        details: flattenError(error),
      },
      requestId,
    };
    return reply.status(400).send(body);
  }

  // @fastify/rate-limit 等插件抛出的带 statusCode 的 HTTP 错误：
  // 优先透传 errorResponseBuilder 提供的契约载荷，否则归一为 4xx 响应。
  const statusCode = _error.statusCode;
  if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
    const payload = _error as FastifyError & { error?: ErrorResponse['error']; requestId?: string };
    if (payload.error) {
      return reply.status(statusCode).send({
        error: payload.error,
        requestId: payload.requestId ?? requestId,
      } satisfies ErrorResponse);
    }
    const code = statusCode === 429 ? 'RATE_LIMITED' : (_error.code ?? 'BAD_REQUEST');
    return reply.status(statusCode).send({
      error: {
        code,
        message:
          statusCode === 429 ? '请求过于频繁，请稍后重试' : error.message || 'Invalid request',
      },
      requestId,
    } satisfies ErrorResponse);
  }

  req.log.error({ err: error, requestId, path: req.url.split('?')[0] }, 'Unhandled error');
  const body: ErrorResponse = {
    error: { code: 'INTERNAL', message: 'Internal server error' },
    requestId,
  };
  return reply.status(500).send(body);
}
