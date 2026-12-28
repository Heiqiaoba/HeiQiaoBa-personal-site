/**
 * 管理端安全边界测试：所有写作台/权限管理端点在**未登录**时必须 401，
 * 且返回统一错误码 UNAUTHORIZED。这是 requirePermission 守卫的核心契约，
 * 防止未来新增路由时漏挂守卫造成越权。
 */
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app';

const protectedRoutes = [
  ['GET', '/api/v1/admin/notes'],
  ['GET', '/api/v1/admin/notes/any-id'],
  ['POST', '/api/v1/admin/notes'],
  ['GET', '/api/v1/admin/users'],
  ['GET', '/api/v1/admin/roles'],
  ['GET', '/api/v1/admin/permissions'],
  ['GET', '/api/v1/admin/audit-logs'],
  ['GET', '/api/v1/me/permissions'],
] as const;

describe('admin route guards', () => {
  it('rejects unauthenticated access to every protected route with 401 UNAUTHORIZED', async () => {
    const app = await buildApp();
    for (const [method, url] of protectedRoutes) {
      const res = await app.inject({
        method,
        url,
        ...(method === 'POST' ? { payload: {} } : {}),
      });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
      expect(res.json().error.code, `${method} ${url}`).toBe('UNAUTHORIZED');
    }
    await app.close();
  });

  it('keeps public reads open', async () => {
    const app = await buildApp();
    for (const url of [
      '/api/v1/notes',
      '/api/v1/tags',
      '/feed.xml',
      '/sitemap.xml',
      '/robots.txt',
    ]) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(200);
    }
    await app.close();
  });
});
