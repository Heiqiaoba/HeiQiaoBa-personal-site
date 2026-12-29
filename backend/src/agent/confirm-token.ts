/**
 * 写操作确认令牌：HMAC-SHA256 签名，绑定用户、会话、工具调用、参数摘要与过期时间。
 *
 * 密钥从 BETTER_AUTH_SECRET 派生并加固定域分隔标签，不新增必填环境变量；
 * 令牌只是一段无状态凭证，一次性消费与过期台账由 AgentConversation 深模块保证。
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

export type ConfirmTokenPayload = {
  userId: string;
  sessionId: string;
  toolCallId: string;
  toolName: string;
  clientMessageId?: string;
  argsHash: string;
  exp: number;
};

const DOMAIN = 'agent:confirm:v1';

function sign(body: string): Buffer {
  return createHmac('sha256', `${DOMAIN}:${env.BETTER_AUTH_SECRET}`).update(body).digest();
}

export function hashConfirmArgs(args: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(args)).digest('hex');
}

export function signConfirmToken(payload: ConfirmTokenPayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${body}.${sign(body).toString('base64url')}`;
}

export function verifyConfirmToken(
  token: string,
  now: number = Date.now(),
): ConfirmTokenPayload | null {
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  const expected = sign(body);
  let actual: Buffer;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8'),
    ) as ConfirmTokenPayload;
    if (
      typeof payload.userId !== 'string' ||
      typeof payload.sessionId !== 'string' ||
      typeof payload.toolCallId !== 'string' ||
      typeof payload.toolName !== 'string' ||
      typeof payload.argsHash !== 'string' ||
      typeof payload.exp !== 'number' ||
      now > payload.exp
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
