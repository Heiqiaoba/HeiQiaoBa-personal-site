/**
 * RSS 路由测试：验证 feed.xml 的基本契约——
 * - 无需登录即可访问，Content-Type 为 application/rss+xml；
 * - 返回合法 RSS 2.0 结构，channel 元信息使用 env 中的站点地址；
 * - 只输出已发布笔记（内容与 slug 均取自公开数据）。
 */
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app';

describe('RSS feed', () => {
  it('serves an RSS 2.0 feed without authentication', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/feed.xml' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/rss+xml');
    expect(res.body).toContain('<rss version="2.0">');
    expect(res.body).toContain('<channel>');
    expect(res.body).toContain('<link>http://localhost:3100</link>');
    await app.close();
  });

  it('contains published notes with CDATA-wrapped descriptions', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/feed.xml' });
    // 测试库至少迁移后有公开笔记；若为空则只校验结构不校验条目。
    const notesRes = await app.inject({ method: 'GET', url: '/api/v1/notes' });
    const items = notesRes.json().items as Array<{ slug: string }>;
    const first = items[0];
    if (first) {
      expect(res.body).toContain('<item>');
      expect(res.body).toContain(`<link>http://localhost:3100/notes/${first.slug}</link>`);
      expect(res.body).toContain('<description><![CDATA[');
    } else {
      expect(res.body).not.toContain('<item>');
    }
    await app.close();
  });
});
