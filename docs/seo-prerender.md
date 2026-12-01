# 文章页 SEO 动态预渲染（Cloudflare Worker）

> 2026-12-01。解决 SPA 初始 HTML 为空壳、社交分享拿不到动态 meta 的问题。

## 方案

在 Cloudflare Worker（`src/index.ts`）里对 `/notes/:slug` 做**运行时 meta 注入**：

1. 访客/爬虫请求 `/notes/my-post`；
2. Worker 先请求后端公开接口 `GET /api/v1/notes/my-post`（**不传 visitorId**，不污染阅读量统计）；
3. 拿到文章后，在静态外壳 `index.html` 的 `<head>` 里注入：
   - `<title>` / `<meta name="description">` / `<link rel="canonical">`
   - Open Graph（`og:title` / `og:description` / `og:url` / `og:image`）
   - Twitter Card（`twitter:card` / `twitter:image`）
   - `BlogPosting` JSON-LD（含文章封面图、发布时间、作者、主页面 URL）
4. 文章不存在、是草稿、或后端暂时不可用时，静默退回原 SPA 外壳（不影响正常访问）。

边缘缓存 5 分钟（`cacheTtl: 300` + `cache-control: max-age=300`），避免每次请求都唤醒 Render 后端。

## 为什么不是构建时预渲染

- 本站前端部署在 Workers Builds，构建环境没有数据库凭据，无法在 build 阶段遍历所有 slug；
- 后端在 Render 免费层会休眠，构建时回源既慢又不可靠；
- 动态注入对新发布文章立即生效，无需重新构建前端。

## 部署要点

`wrangler.jsonc` 的 `assets.run_worker_first` 已包含 `/notes/*`，确保 Worker 先于静态资源处理文章路由（无需修改前端构建命令）。`BACKEND_URL` 仍是原来那个 Render 后端地址，无需新增配置。

## 验证

1. 部署后执行：

   ```bash
   curl -s https://<你的域名>/notes/<任意已发布文章slug> | head -30
   ```

   应能看到 `<title>文章标题 · 黑巧巴笔记</title>`、`og:title`、`BlogPosting` 等。

2. 设置封面图的文章，HTML 里应包含 `og:image` 和 `twitter:image`。

3. 微信/微博/Twitter 分享预览应显示对应标题与封面图。

4. 草稿 slug 返回原 SPA 外壳（由前端路由显示“笔记不存在”），不泄露草稿内容。
