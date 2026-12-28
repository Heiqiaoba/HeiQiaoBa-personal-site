/**
 * 公开运行时配置：前端启动时拉取，避免评论等可选功能改配置就要重新构建。
 * GET /api/v1/public-config → 只返回可公开的非敏感项（挂在 /api/v1 前缀下）。
 */
import type { FastifyInstance } from 'fastify';
import { env } from '../config/env.js';

export async function publicConfigRoutes(app: FastifyInstance) {
  app.get('/public-config', async () => ({
    // 公开只读体验账号：前端登录页展示用（密码本就是公开的，只读账号无写权限）。
    demo:
      env.DEMO_EMAIL && env.DEMO_PASSWORD
        ? { email: env.DEMO_EMAIL, password: env.DEMO_PASSWORD }
        : null,
    giscus:
      env.GISCUS_REPO && env.GISCUS_REPO_ID && env.GISCUS_CATEGORY && env.GISCUS_CATEGORY_ID
        ? {
            repo: env.GISCUS_REPO,
            repoId: env.GISCUS_REPO_ID,
            category: env.GISCUS_CATEGORY,
            categoryId: env.GISCUS_CATEGORY_ID,
          }
        : null,
  }));
}
