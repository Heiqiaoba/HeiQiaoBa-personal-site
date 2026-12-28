# 免费部署指南：Cloudflare Workers + Render + Neon

> 目标：不买域名、不买服务器，用免费额度让个人站公开可访问。
> 生产即测试环境；后端 Render 免费层会休眠，首次访问有 30~50 秒冷启动，属正常。

## 架构与关键点

```
访客浏览器
  │  https://<项目名>.<子域>.workers.dev
  ├─ /            → Cloudflare Worker 托管的前端静态文件（frontend/dist）
  ├─ /api/*  ─────┐
  ├─ /uploads/* ──┼─ Worker 同源反向代理 → Render 后端 → Neon 数据库
  └─ /feed.xml ───┘
```

**为什么用 Worker 代理而不是直接跨域**：本站认证是 HttpOnly Cookie + `SameSite=Lax`。如果前端和 API 不同源，浏览器视为跨域，Cookie 不会带上，会出现"登录成功但马上掉线"。代理后浏览器全程只认一个域名，Cookie 正常。

**为什么是 Workers 而不是 Pages**：Cloudflare 现在新建 Git 项目默认走 Workers Builds。本项目用 `wrangler.jsonc` 把前端当静态资源托管，同时用一个轻量 Worker（`src/index.ts`）做同源代理。这样既能自动部署，又能保留 Cookie 同源。

需要准备的免费账号：GitHub、Cloudflare、Render、Neon。

---

## 第 1 步：Neon 建数据库

1. 注册 https://neon.tech，新建 Project，区域选 `Asia Pacific (Singapore)`
2. 只开启 **Postgres database**（其余 Object storage / Functions / AI / Realtime / Better Auth 都不用）
3. 复制 **Connection string**（形如 `postgresql://user:pass@ep-xxx...neon.tech/neondb?sslmode=require`），第 3 步要用

## 第 2 步：Cloudflare Workers 部署前端

1. Cloudflare Dashboard → Workers & Pages → Create → 连接 GitHub 仓库 `Heiqiaoba/HeiQiaoBa-personal-site`
2. 构建设置：
   - **项目名称**：`heiqiaoba-personal-site`
   - **构建命令**：`cd frontend && pnpm install --frozen-lockfile && pnpm build`
   - **部署命令**：`npx wrangler deploy`
   - **预览命令**：`npx wrangler preview`（可关闭预览构建）
   - 环境变量 `NODE_VERSION=22`（如提示缺 pnpm 再加 `PNPM_VERSION=9`）
3. 部署成功后，地址形如 `https://heiqiaoba-personal-site.<子域>.workers.dev`
   - 若看到带部署 ID 前缀的 URL（如 `1352bf35-...`），那是某次构建的专属地址，对外用不带前缀的稳定地址

> 若连接 GitHub 报"无法安装在账户上"，去 https://github.com/settings/installations 卸载 Cloudflare 应用后重新授权；仓库权限选 "Only select repositories" 只勾本项目。

## 第 3 步：Render 部署后端

1. Render → New → Web Service → 连同一个 GitHub 仓库
2. 设置：
   - **Runtime**：Docker
   - **Dockerfile Path**：`backend/Dockerfile`
   - **Docker Build Context**：`./backend`
   - **Plan**：Free
3. 环境变量（可用 .env 批量导入）：

```env
NODE_ENV=production
PORT=3000
HOST=0.0.0.0
DATABASE_URL=<第 1 步的 Neon 连接串>
BETTER_AUTH_SECRET=<openssl rand -base64 32 生成>
BETTER_AUTH_URL=<前端 workers.dev 地址>
CORS_ORIGIN=<前端 workers.dev 地址>
DB_POOL_MAX=5
ENABLE_DOCS=false
LOG_LEVEL=info
# 可选：公开只读体验账号（填了会在登录页展示；先运行 pnpm create-viewer 建账号）
# DEMO_EMAIL=<viewer-account-email>
# DEMO_PASSWORD=<viewer-account-password>
# 可选：Giscus 评论（四项全填才启用，运行时生效，改后重启服务即可）
# GISCUS_REPO=Heiqiaoba/repo
# GISCUS_REPO_ID=R_xxx
# GISCUS_CATEGORY=Announcements
# GISCUS_CATEGORY_ID=DIC_xxx
# 可选：图片存到 S3 兼容服务（如 Cloudflare R2），解决 Render 重启丢图
# STORAGE_DRIVER=s3
# S3_ENDPOINT=https://xxx.r2.cloudflarestorage.com
# S3_BUCKET=heiqiaoba-images
# S3_ACCESS_KEY=xxx
# S3_SECRET_KEY=xxx
# S3_PUBLIC_URL=https://images.example.com
# 可选：管理员专属 Agent 演示浮窗（未配 Key 用 mock 模型，配了 Key 即走真实模型）
# ENABLE_AGENT=true
# ENABLE_AGENT_LLM=true
# LLM_BASE_URL=https://api.deepseek.com/v1
# LLM_API_KEY=<DeepSeek API Key，配置后自动切换真实模型；不配则保持 mock>
# LLM_MODEL=deepseek-chat
```

> ⚠️ `BETTER_AUTH_URL` / `CORS_ORIGIN` 填**前端地址**，不是 Render 地址，否则会话 Cookie 与重定向会错。

4. 部署成功后拿到后端地址：`https://heiqiaoba-personal-site.onrender.com`。验证：`/api/v1/health` 返回 `{"status":"ok"}`。

数据库迁移在容器启动时自动执行（`node dist/db/migrate.js`），首次启动自动建表。

## 第 4 步：配置同源代理（BACKEND_URL）

`BACKEND_URL` 已写在 [`wrangler.jsonc`](../wrangler.jsonc) 的 `vars` 里，**每次部署自动生效**，不需要在 Cloudflare 面板里手动添加。换后端地址时改这个文件提交即可。

> 早期版本让用户在面板里手动加 Secret，但 Workers Builds 从 Git 重新部署时可能丢失该值，现已改为代码内声明，一劳永逸。

前端的 `/api`、`/uploads`、`/feed.xml` 都会由 Worker 转发到该地址。

## 第 5 步：创建账号

站点**不开放公开注册**（Better Auth `disableSignUp: true`，登录页已移除注册入口）。所有账号由管理员手工创建：作者账号用 `create-admin`，只读体验账号用 `create-viewer`。

**方式 A（推荐，免费）**：Neon 控制台 → SQL Editor，执行 `create-admin` 等价 SQL（见对话记录），创建 `role=admin` 的账号。

**方式 B**：Render Shell（付费实例）执行 `node dist/db/create-admin.js <email> <name> <password>`。

**方式 C**：本地把 `DATABASE_URL` 指向 Neon 后执行同一脚本：
```bash
cd backend
DATABASE_URL='<Neon连接串>' node dist/db/create-admin.js <email> <name> '<password>'
```

创建后打开前端 `/login` 登录，进 `/write/settings` **立刻改密码**。

---

## 已实现功能验证清单

> 以下为本仓库已实现的功能点，部署后按此逐项验收（勾选表示功能已落地，仍需在你的环境实测确认）。

- [x] 首页 / 笔记列表 / 详情能打开
- [x] 公开注册已关闭（登录页无注册入口；`disableSignUp: true`），账号由管理员用 `create-admin` / `create-viewer` 创建
- [x] 详情页点赞按钮可用，刷新后状态保持（按浏览器本地 visitorId 去重）
- [x] 阅读量打开详情后 +1
- [x] 埋点上报：浏览器 Network 可见 `POST /api/v1/telemetry` 返回 202（含 page_view / note_view）；`ENABLE_TELEMETRY=false` 可关闭
- [x] 作者账号进后台 → 侧边栏「埋点看板」，能看到事件总数、独立访客、每日趋势、事件分布、热门页面与最近事件
- [x] 作者账号能进后台，新建/发布/删除笔记
- [x] 退出登录后会话状态正常（Cookie 同源成功）

### 埋点看板说明

埋点事件落在 `telemetry_events` 表（迁移 `0004` 自动建表），由 `src/lib/telemetry-sink.ts` 在接收事件时写入。看板数据在 `GET /api/v1/telemetry/dashboard?days=7`，**仅管理员可访问**（`requireAdmin` 守卫，普通用户返回 401）。看板支持 1/7/30 天区间切换，展示：

- 概览卡片：事件总数、独立访客（按 sessionId 去重）、区间天数、page_view 数
- 每日趋势柱状图、事件类型分布、热门页面 TOP10、最近事件明细

> 看板在写作台侧边栏「埋点看板」入口。埋点只记录脱敏路径（无 query）与标量 props，登录时由后端补全 userId。

### RBAC 权限体系

- **角色**：内置 `admin`（全部权限）与 `guest`（无任何管理权限，新注册用户默认此角色）；可在后台新建自定义角色
- **权限**：按钮/接口级，共 17 个内置（`note:create`、`user:role`、`permission:manage` 等），后端代码 `ALL_PERMISSIONS` 是内置权威定义；后台可再新增自定义权限
- **安全阀**：禁止降级/封禁/删除「最后一个可用管理员」（`countActiveAdmins`），防止把自己锁在门外；也不能删除自己的账号
- **校验公共方法**：后端 `requirePermission(code)` 守卫（[`lib/context.ts`](../backend/src/lib/context.ts)）+ `hasPermission(userId, code)`（[`services/rbac.service.ts`](../backend/src/services/rbac.service.ts)）；前端 `usePermissions()/Can/can()`（[`lib/permissions.tsx`](../frontend/src/lib/permissions.tsx)）
- **管理界面**：写作台 → 用户管理 / 角色管理 / 权限管理（各按钮按权限显隐；内置角色不可改删）
  - 权限支持完整增删改查（新增 `permission:manage`）；内置权限不可删/不可改 code，自定义权限可删
  - 角色编辑弹窗按分组提供「全选/取消/反选」勾选
  - 内置权限部署时幂等补齐；用户自建权限不会被覆盖
- **账户设置**：顶部导航「账户设置」（所有登录用户可见，可改密码）；旧 `/write/settings` 已指向同一页面
- 迁移 `0005` 自动建 `permissions`/`roles`/`role_permissions` 表，种子数据由 `migrate.ts` 幂等写入

### SEO：动态 sitemap 与 robots

`/sitemap.xml` 与 `/robots.txt` 由后端动态生成（[`backend/src/routes/sitemap.ts`](../backend/src/routes/sitemap.ts)），域名取 `BETTER_AUTH_URL`，包含全部已发布笔记与 lastmod；Cloudflare Worker 把这两个路径代理到后端。前端 `public/` 下的同名文件仅供本地 dev server 使用（不含旧域名和文章）。

### 冷启动无感提示（前端）

针对 Render 免费层休眠唤醒，前端内置了全局监测（`src/lib/backendWake.ts` + `components/BackendWakeMonitor.tsx`）：

- 进入页面后端正常 → **完全静默**，不打扰用户；
- 首次探测失败，或浏览中 API 返回网关错误（502/503/504）/ 网络错误 → 显示「正在唤醒站点」提示，每 3 秒探测一次（最多 90 秒）；
- 恢复后**自动刷新**之前失败的数据查询，并显示一次「站点已就绪」短暂提示；
- 超时则提示「暂时无法连接」，用户可稍后刷新。

首页底部「站点状态」也接入了同一状态源，而非各自轮询。

### 定时保活（推荐外部 cron 服务）

> ⚠️ **重要教训**：GitHub Actions 的 `schedule` 对免费账号**限流严重**——实测 57 小时只触发了 7 次（本应 340 次），远达不到"每 10 分钟"的要求，无法阻止 Render 休眠。仓库自带的 [`.github/workflows/keep-alive.yml`](../.github/workflows/keep-alive.yml) 仅作补充，已改为"超时 120 秒且永不失败"。

**可靠的保活方案：外部 cron 服务（推荐 cron-job.org，免费）**

1. 注册 https://cron-job.org （免费账号足够）
2. 新建任务：
   - URL：`https://heiqiaoba-personal-site.onrender.com/api/v1/health`
   - 间隔：**每 10 分钟**（或 5 分钟更保险）
   - 超时：设为 120 秒
3. 保存并启用，任务历史里应能看到每 10 分钟一次 HTTP 200

它不受 GitHub 限流影响，是真正准时的定时器。前端的唤醒提示仍保留作为兜底。

## 已知限制与后续

1. **Render 免费层休眠**：15 分钟无请求后停机。需用外部 cron（cron-job.org）保活；GitHub Actions 定时限流严重，不可靠（见上）。若不做保活，首个请求会冷启动 30~90 秒。介意就升级付费层（$7/月）。
2. **图片持久化**：默认 `local` 存在容器内，重启会丢。已实装 `S3Storage`——填 `STORAGE_DRIVER=s3` + 5 个 `S3_*` 变量（推荐 Cloudflare R2，免费 10GB）即可持久化。
3. **workers.dev 域名**：国内访问偶有不稳定，正式使用建议绑定自己的域名（无需备案，Cloudflare 海外节点）。
4. **数据库连接数**：Neon 免费层连接少，`DB_POOL_MAX=5` 已按此设置。
5. **埋点数据**：保留 90 天，服务启动时自动清理（`cleanupTelemetry`），看板显示存储用量。

**匿名埋点说明**：`POST /api/v1/telemetry` 刻意不要求认证（未登录访客的 `page_view` 也采集），事件类型白名单限定为 `page_view / note_view / note_create / click / api_error / js_error / unhandled_rejection`，并配置 200/min 独立限流防滥用；看板数据 `GET /api/v1/telemetry/dashboard` 仍需 `analytics:read` 权限。若不需要埋点，在后端环境变量设置 `ENABLE_TELEMETRY=false` 即可关闭接收端点（返回 404），看板将不再有新数据。

## 备份与恢复（生产）

仓库提供三个备份脚本，覆盖本地与生产环境：

| 脚本 | 覆盖范围 | 凭据来源 |
|---|---|---|
| `scripts/backup.sh` | 本地 docker-compose 的 PostgreSQL + `backend/uploads/` | compose 默认值 / `.env.production` |
| `scripts/backup-neon.sh` | 生产 Neon 数据库（逻辑备份 custom format） | `DATABASE_URL`（环境变量或本地 gitignore 的 env 文件） |
| `scripts/backup-r2.sh` | 生产 R2 桶内所有对象（图片） | wrangler 登录态 / `CLOUDFLARE_API_TOKEN` 或 rclone remote |

> 脚本不含任何硬编码密钥。建议通过 cron / 外部定时器定期执行并把产物传到异地（如另一云存储）。

### 备份

```bash
# 生产数据库（需本地安装 PostgreSQL 客户端，提供 pg_dump）
DATABASE_URL='<Neon 连接串>' ./scripts/backup-neon.sh

# R2 图片（wrangler 需先 npx wrangler login；或改用 rclone）
R2_BUCKET=heiqiaoba-images ./scripts/backup-r2.sh
# 可选：R2_BACKEND=rclone RCLONE_REMOTE=r2:heiqiaoba-images ./scripts/backup-r2.sh
```

输出默认写入 `backups/`（已 gitignore）。可设置 `BACKUP_RETENTION_DAYS=30` 自动清理旧备份。

### 恢复

```bash
# 1) 数据库：pg_restore 直接恢复到目标库（custom format）
pg_restore --clean --if-exists --no-owner -d '<目标 DATABASE_URL>' backups/neon-backup-<时间戳>.dump

# 2) R2 图片：把备份目录的对象重新上传
#    wrangler：遍历 r2-backup-<时间戳>/ 下的文件执行
npx wrangler r2 object put "heiqiaoba-images/<key>" --file="r2-backup-<时间戳>/<key>"
#    rclone：rclone copy r2-backup-<时间戳> r2:heiqiaoba-images

# 3) 本地 docker 库（backup.sh 产物）
tar xzf backups/backup-<时间戳>.tar.gz -C restore/
docker compose exec -T postgres psql -U postgres -d app < restore/database.sql
cp -a restore/uploads/. backend/uploads/
```

恢复后建议核对：`/api/v1/health` 返回 ok、文章列表/图片可访问、登录会话正常。

## 本项目已做的部署准备

- `wrangler.jsonc`：Worker + 静态资源 + SPA 回退 + 代理路由配置
- `src/index.ts`：同源反向代理 Worker（`/api`、`/uploads`、`/feed.xml` → `BACKEND_URL`）
- 后端启动自动迁移；ESM 产物已补 `.js` 扩展名，可被 Node 原生解析
- 生产环境 Fastify logger 用配置对象（非 Pino 实例），避免启动报错
- `BETTER_AUTH_URL` / `CORS_ORIGIN` / `BACKEND_URL` 均通过环境变量配置
- 认证 Cookie 在生产环境自动加 `secure`（`NODE_ENV=production`）

## 导入本地示例笔记（可选）

本地开发库里有 5 篇示例笔记、9 个标签和 10 条关联，线上 Neon 初始为空。若想把它们搬到线上：

1. 打开 [`docs/import-sample-notes.sql`](import-sample-notes.sql)，复制全部内容
2. Neon 控制台 → SQL Editor → 粘贴 → Run
3. 脚本幂等（`ON CONFLICT DO NOTHING`），重复执行不会覆盖已有内容

> 该 SQL 由本地 `app` 库导出，Markdown 正文用 PostgreSQL `E'...'` 转义为单行，已验证可在空库完整导入 5/9/10 条记录。
