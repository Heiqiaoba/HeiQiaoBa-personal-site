# 黑巧巴笔记（HeiQiaoBa-personal-site）

仓库：https://github.com/Heiqiaoba/HeiQiaoBa-personal-site

**🌐 在线访问：https://heiqiaoba-personal-site.a634086776.workers.dev/**

由 [`create-project.sh`](../create-project.sh) 从全栈模板生成的项目骨架，现已实现博客核心功能。
**公开注册已关闭**。作者账号可进入写作台发布笔记；另提供一个公开的只读体验账号（见下），供游客登录写作台浏览。

## 目录

- `frontend/` — React 18 + Vite 5 + TypeScript + Ant Design 5 + TanStack Query
- `backend/` — Node 22 + Fastify 5 + Drizzle ORM + PostgreSQL 16 + Better Auth
- `src/index.ts` — Cloudflare Worker：静态前端 + 同源代理 + 文章页 SEO 动态预渲染
- `docs/` — 部署/配置/规划文档与 12 篇博客日记（`docs/diary/`）
- `AGENTS.md` — AI 协作规范（**commit 中英双语**为强制要求）

## 端口

| 服务 | 地址 |
|---|---|
| 前端 | http://localhost:5174 |
| 后端 | http://localhost:3100 |
| API 文档 | http://localhost:3100/docs |
| PostgreSQL | localhost:5433 |

## 日常一键启动 / 关闭（本地开发）

```bash
./scripts/start.sh   # 一键启动：Colima → PostgreSQL → 后端 → 前端
./scripts/stop.sh    # 一键关闭：前端 + 后端 + PostgreSQL
```

`start.sh` 会检查 Docker 引擎（Colima）是否运行，没有就自动启动；重复执行安全。
`stop.sh` 默认保留 Colima（共享引擎，其他项目可能在用），彻底关闭可执行 `colima stop`。

## 首次启动

```bash
# 1. 生成环境变量（含强随机 BETTER_AUTH_SECRET）
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env

# 2. 后端：依赖 + 数据库 + 迁移
cd backend
pnpm install
docker compose up -d postgres
pnpm db:migrate       # 迁移文件已随仓库提供，直接执行；仅改 schema 后才需 db:generate
pnpm dev

# 3. 前端（另开终端）
cd ../frontend
pnpm install
pnpm dev
```

> 仓库已提供迁移文件与作者账号初始化脚本，首次启动不需要 `db:generate`。
> 作者账号：`cd backend && pnpm create-admin <email> <name> <password>`。

## 功能

- **前台**：首页/列表（vanBlog 风格文章卡片）、详情（目录 TOC、代码复制、阅读进度、上下篇）、深浅主题、中英双语
  - 标签云 `/tags` 与标签详情 `/tags/:name`；列表/详情显示字数与预计阅读时间
  - Markdown 增强：GFM 脚注、Mermaid 图表（按需加载）、长代码块折叠
  - 置顶文章优先展示；同一「系列」的文章在详情页按系列导航
  - 相关推荐：详情页底部按标签相似度推荐 5 篇
  - 独立搜索页 `/search`：关键词 + 标签 + 日期范围组合过滤，结果高亮
  - 收藏夹：分组管理、JSON 导入/导出备份；移动端汉堡菜单导航
- **编辑器**：ByteMD（vanBlog 同款内核）—— GFM / 数学公式 / 代码高亮 / 图片上传（本地 uploads/，经 /uploads/* 访问）
  - 版本历史：每次保存留一版（最近 20 版），误改可一键恢复
  - Markdown 导入/导出：支持带 frontmatter 的文档批量导入、全部文章导出为 Markdown
  - 图片上传自动转 WebP + 限宽 1920px（sharp），GIF 保留原样
- **埋点看板**：重设计 UI —— 环比概览卡、渐变趋势图、事件占比、热门文章 Top 10、热门页面、错误事件统计、最近事件明细
- **SEO**：Cloudflare Worker 对 `/notes/:slug` 动态注入 title / OG / JSON-LD（不执行 JS 的社交爬虫也能读到），边缘缓存 5 分钟，详见 [`docs/seo-prerender.md`](docs/seo-prerender.md)
- **移动端**：前台与写作台（含编辑器页）均有汉堡菜单/抽屉导航，表格横向滚动、编辑器上下分栏
- **CI**：PR / push 自动跑前后端 typecheck + lint + test（`.github/workflows/ci.yml`）
- **告警**：健康检查监控与故障排查指南见 [`docs/health-alerts.md`](docs/health-alerts.md)
- **示例内容**：`docs/diary/` 下有 12 篇博客日记（含门户与 EMS 两篇项目介绍；已导入 Neon 并发布）
- **写作台**：`/write` 独立后台布局（侧边栏），含概览统计、文章管理、草稿箱、分栏 Markdown 编辑器
  - `/write` 概览 · `/write/articles` 文章管理 · `/write/drafts` 草稿箱 · `/write/new` 新建
- **权限**：公开注册关闭；后端 `requirePermission` 是唯一安全边界。内置角色：`admin`（全部）、`viewer`（只读）、`guest`（无权限）
  - 管理员：由 `pnpm create-admin` 创建，可增删改
  - 只读访客：由 `pnpm create-viewer` 创建，可浏览概览/文章/草稿/图片/埋点/操作日志（用户/角色/权限管理和账户设置页不可见），任何增删改接口都会被后端拒绝

## 作者账号

首次部署需创建管理员账号（公开注册已关闭）：

```bash
cd backend
pnpm create-admin <email> <name> <password>   # 密码至少 8 位
```

创建后把输出的 `ADMIN_USER_ID` 配到 `.env` 的 `ADMIN_USER_IDS`（双保险）。

## 只读体验账号（公开）

供游客登录写作台浏览，无任何增删改权限（后端逐接口校验）：

```
邮箱：<viewer-account-email>       # 示例占位符，部署时替换
密码：<viewer-account-password>    # 示例占位符，部署时替换
```

登录页会展示该账号并提供「一键填入」。重建账号：`cd backend && pnpm create-viewer <email> <name> <password>`。
要在登录页展示，需在后端环境变量配置 `DEMO_EMAIL` / `DEMO_PASSWORD`（见 `backend/.env.example`）。

> 该账号密码公开是刻意设计：它能看到的页面（概览/文章/草稿/图片/埋点/操作日志）都是只读的；用户管理、角色管理、权限管理和账户设置页对它隐藏，写接口在后端直接 403；改密码接口也在后端守卫（app.ts 的 `change-password` 检查）拒绝，前端同样隐藏改密表单与入口。
>
> **示例占位符说明**：上方邮箱/密码仅为文档示例，非线上真实凭据。实际账号由部署者用 `create-viewer` 创建并配置到 `DEMO_EMAIL` / `DEMO_PASSWORD`。**密钥轮换**：若真实凭据曾写入仓库或文档，视为泄露——在 Better Auth 改密并轮换 `BETTER_AUTH_SECRET`（旧会话随即失效），必要时在 Neon 执行 `DELETE FROM sessions` 强制全量下线。

## 脚手架保留的能力

认证（Better Auth）、受保护路由、统一错误处理、请求追踪 ID、限流、
Drizzle 迁移、埋点、Vitest、Biome、Dockerfile、i18n（zh/en）。

新增业务时：后端在 `backend/src/db/schema.ts` 加表并 `pnpm db:generate`；
前后端共用的类型放在各自的 `contract.ts`（两边各一份，需同步）。

## 文档索引

| 文档 | 内容 |
|---|---|
| [`docs/deploy-free.md`](docs/deploy-free.md) | Cloudflare Workers + Render + Neon 免费部署全流程 |
| [`docs/optional-setup.md`](docs/optional-setup.md) | Giscus 评论、R2 图床、DEMO 账号等可选配置 |
| [`docs/seo-prerender.md`](docs/seo-prerender.md) | 文章页 SEO 动态预渲染原理与验证 |
| [`docs/health-alerts.md`](docs/health-alerts.md) | UptimeRobot 监控与故障排查 |
| [`docs/known-issues.md`](docs/known-issues.md) | 已知问题与历史记录 |
| [`docs/roadmap.md`](docs/roadmap.md) | 早期功能规划（大部分已实现） |
| [`docs/design-vanblog-inspired.md`](docs/design-vanblog-inspired.md) | 界面设计参考 |
| [`docs/diary/`](docs/diary/) | 12 篇博客日记 Markdown（可直接用后台导入） |
| [`AGENTS.md`](AGENTS.md) | AI 协作规范：中英双语 commit、验证与迁移约定 |

## 版权声明

本项目采用 MIT 许可证（见 [`LICENSE`](LICENSE)），可自由使用、修改与再分发；界面设计借鉴 vanBlog 的视觉布局与交互模式，未复制其源码。

> 提交代码前请阅读 `AGENTS.md`：commit message 必须中英双语，且提交前通过 typecheck / test / build。
