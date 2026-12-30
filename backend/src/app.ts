/**
 * Fastify 应用装配模块：唯一的 buildApp 工厂，组装插件、钩子、错误处理与业务路由。
 *
 * 依赖 config（env/logger）、lib/auth、middleware 与各 routes 模块；被 index.ts
 * 用于启动服务，也被所有测试通过 buildApp() + inject 注入请求，因此不在此处监听端口。
 *
 * 关键设计决策：Better Auth 的 Node handler 必须在 onRequest 钩子里 hijack
 * /api/auth/*，早于 Fastify 的 JSON body parser 接管原始请求——否则 body 流会被
 * parser 消费，Better Auth 读到 undefined。hijack 会绕过 onSend 链，故手动补 CORS
 * 与 x-request-id 响应头。全局限流与认证端点自身限流叠加，健康探针显式豁免。
 */
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { toNodeHandler } from 'better-auth/node';
import Fastify from 'fastify';
import { isAgentInjected } from './agent/internal-request.js';
import { env, isProd } from './config/env.js';
import { requestLogger } from './config/logger.js';
import { auth } from './lib/auth.js';
import { resolveSession } from './lib/context.js';
import { Errors } from './lib/errors.js';
import { UPLOAD_DIR } from './lib/storage.js';
import { errorHandler } from './middleware/error-handler.js';
import { agentRoutes } from './routes/agent.js';
import { feedRoutes } from './routes/feed.js';
import { healthRoutes } from './routes/health.js';
import { noteRoutes } from './routes/notes.js';
import { publicConfigRoutes } from './routes/public-config.js';
import { rbacRoutes } from './routes/rbac.js';
import { sitemapRoutes } from './routes/sitemap.js';
import { telemetryRoutes } from './routes/telemetry.js';
import { uploadRoutes } from './routes/upload.js';

/**
 * 构建并装配完整的 Fastify 实例（不监听端口）。
 *
 * 导出为工厂而非单例：测试可对每个用例创建隔离实例并用 inject 发请求，
 * 避免端口占用与全局状态串扰。装配顺序有意为之：安全/跨域/限流插件 →
 * Better Auth hijack → 文档 → 统一错误处理 → /api/v1 业务路由。
 *
 * @returns 已注册全部插件与路由、可直接 listen 或 inject 的 Fastify 实例
 */
export async function buildApp() {
  const app = Fastify({
    // Fastify accepts a config object or `true`, not a Pino instance.
    // Our Pino logger already sets level/redact, so let Fastify build its own
    // internal logger with the same level; request logging uses requestLogger.
    logger: isProd ? { level: env.LOG_LEVEL ?? 'info' } : false,
    trustProxy: true,
    genReqId: () => crypto.randomUUID(),
  });

  // 每个响应返回请求 ID，便于日志追踪与用户反馈；同时挂请求作用域 logger
  const startedAt = new WeakMap<object, number>();
  app.addHook('onRequest', async (req) => {
    req.log = requestLogger(req.id, req.method, req.url);
    startedAt.set(req.raw, Date.now());
  });
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('x-request-id', req.id);
    return payload;
  });
  // 结构化访问日志：字段稳定（requestId/method/path/status/duration），便于日志系统聚合。
  // 不记录 query（避免 token 等敏感参数入日志）。
  app.addHook('onResponse', async (req, reply) => {
    const start = startedAt.get(req.raw) ?? Date.now();
    req.log.info(
      {
        method: req.method,
        path: req.url.split('?')[0],
        status: reply.statusCode,
        durationMs: Date.now() - start,
      },
      'request completed',
    );
    startedAt.delete(req.raw);
  });

  // 安全 / 跨域 / 限流
  await app.register(helmet, {
    contentSecurityPolicy: isProd ? undefined : false,
  });
  await app.register(cors, {
    origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()),
    credentials: true,
  });
  // 图片上传：multipart 解析 + /uploads/* 静态托管
  await app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
  await app.register(fastifyStatic, {
    root: UPLOAD_DIR,
    prefix: '/uploads/',
    decorateReply: false,
  });
  // 全局限流 100/min；认证端点自身有更严的 20/min（见 lib/auth.ts），
  // 健康探针在路由上显式豁免（见 routes/health.ts）。
  // Agent 内部 app.inject 携带进程随机令牌，放行以免与真实用户共享 127.0.0.1 配额桶。
  await app.register(rateLimit, {
    max: 100,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.ip,
    allowList: (req) => isAgentInjected(req),
    errorResponseBuilder: (req) => ({
      statusCode: 429,
      error: { code: 'RATE_LIMITED', message: '请求过于频繁，请稍后重试' },
      requestId: req.id,
    }),
  });

  // Better Auth：挂载到 /api/auth/*（必须在 JSON body parser 之前接管原始请求）
  // 原因：Fastify 默认 parser 会提前消费 body 流，Better Auth 将读到 undefined；
  // 用 onRequest + hijack 直接把 req.raw/res.raw 交给 Node handler 可保住原始 body。
  const authHandler = toNodeHandler(auth);
  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/api/auth/')) {
      // 只读角色禁止改密码：公开体验账号的密码是登录页展示的一部分，
      // 被访客改掉会导致 DEMO_PASSWORD 与真实凭证不一致。
      // 在 hijack 之前用现成的会话解析判角色，Better Auth 自身的 hooks.before
      // 在这个阶段尚未解析 cookie（ctx.context.session 为 null），故不能用。
      if (req.url.split('?')[0] === '/api/auth/change-password') {
        const ctx = await resolveSession(req);
        if (ctx && ctx.role !== 'admin') {
          throw Errors.forbidden('Read-only accounts cannot change password');
        }
      }
      // hijack 会绕过 Fastify 的 onSend 链，手动补上 CORS 与 x-request-id 响应头
      const origin = req.headers.origin;
      if (
        origin &&
        env.CORS_ORIGIN.split(',')
          .map((s) => s.trim())
          .includes(origin)
      ) {
        reply.raw.setHeader('access-control-allow-origin', origin);
        reply.raw.setHeader('access-control-allow-credentials', 'true');
        reply.raw.setHeader('vary', 'origin');
      }
      reply.raw.setHeader('x-request-id', req.id);
      reply.hijack();
      await authHandler(req.raw, reply.raw);
    }
  });

  // API 文档（生产默认关闭；开启时用 Bearer Token 简单保护）
  if (env.ENABLE_DOCS) {
    await app.register(swagger, {
      openapi: {
        info: { title: '黑巧巴笔记 API', version: '0.1.0' },
        servers: [{ url: env.BETTER_AUTH_URL }],
        components: {
          securitySchemes: {
            cookieAuth: { type: 'apiKey', in: 'cookie', name: 'app_session_token' },
          },
        },
      },
    });
    await app.register(swaggerUi, {
      routePrefix: '/docs',
      uiConfig: { docExpansion: 'list' },
    });
    if (env.DOCS_TOKEN) {
      app.addHook('onRequest', async (req, reply) => {
        if (
          req.url.startsWith('/docs') &&
          req.headers.authorization !== `Bearer ${env.DOCS_TOKEN}`
        ) {
          await reply
            .status(401)
            .send({ error: { code: 'UNAUTHORIZED', message: 'Docs access denied' } });
        }
      });
    }
  }

  // 统一错误处理
  app.setErrorHandler(errorHandler);

  // RSS / 站点地图 / robots：挂在根路径（不带 /api 前缀）
  await feedRoutes(app);
  await sitemapRoutes(app);
  // Agent 演示路由注册在根实例：工具执行器持有的完整路径与 app.inject 保持一致
  // ENABLE_AGENT=false 时不注册路由，可一键关闭整个 Agent 能力
  if (env.ENABLE_AGENT) await agentRoutes(app);

  // 业务路由统一挂到 /api/v1
  await app.register(
    async (api) => {
      await healthRoutes(api);
      await telemetryRoutes(api);
      await noteRoutes(api);
      await uploadRoutes(api);
      await rbacRoutes(api);
      await publicConfigRoutes(api);
    },
    { prefix: '/api/v1' },
  );

  return app;
}
