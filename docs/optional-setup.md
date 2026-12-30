# 可选功能配置指南（Giscus 评论 / R2 图片持久化 / 管理员 Agent 演示）

> 这两项不影响站点基本功能，按需配置。只需在 **Render 后端环境变量**里填写，改完重启服务即可；前端无需重新构建。

## 一、开启 Giscus 评论

Giscus 把评论存到 GitHub Discussions，零数据库、免审核，免费。

### 步骤

1. 确保你的仓库 `Heiqiaoba/HeiQiaoBa-personal-site` 是**公开**的
2. 在仓库 Settings → Features 里勾选 **Discussions**
3. 打开 https://giscus.app ，按提示填写：
   - 语言选中文
   - 仓库填 `Heiqiaoba/HeiQiaoBa-personal-site`
   - 页面与 Discussion 的映射选 **Specific discussion（按 slug）**——本项目给 giscus 传的 `data-mapping=specific`、`data-term=文章 slug`，这样每篇文章对应一个独立讨论串，标题改动不会导致评论丢失
   - Category 选一个（如 `Announcements`）
4. 页面底部会生成 4 个值，复制：`repo`、`repo-id`、`category`、`category-id`

> 注意：仓库必须是**公开**的，且当前登录的 GitHub 账号对仓库有读写权限（评论以该账号身份发布）。站点访客只需能读到公开讨论即可，无需登录本站。

### 填到 Render（后端服务 → Environment）

```
GISCUS_REPO=Heiqiaoba/HeiQiaoBa-personal-site
GISCUS_REPO_ID=R_xxx
GISCUS_CATEGORY=Announcements
GISCUS_CATEGORY_ID=DIC_xxx
```

重启服务后，打开任意文章详情页，底部就会出现评论区。验证接口：`GET /api/v1/public-config` 应返回 `giscus` 对象（不为 null）。

> 不想开启就不填，评论区静默隐藏，无任何副作用。

## 二、图片存到 Cloudflare R2（解决重启丢图）

默认图片存后端容器 `uploads/`，Render 重新部署会清空。R2 免费 10GB，无出站流量费。

### 步骤

1. 打开 https://dash.cloudflare.com → **R2** → 创建存储桶，例如 `heiqiaoba-images`
2. 桶设置 → **Settings** → 开启 **Public Access**（或用自定义域绑定一个公开域名）
   - 开启后会得到一个 `https://pub-xxx.r2.dev` 形式的公开域名；绑定自定义域（如 `images.example.com`）也可以，填到 `S3_PUBLIC_URL` 即可
3. 记下：
   - **Account ID**（R2 页面右侧）
   - 桶名
4. 创建 API Token：R2 → **Manage R2 API Tokens** → Create token，权限选 **Object Read & Write**，只选这个桶
5. 记下 Access Key ID 与 Secret Access Key

> 想用阿里云 OSS、AWS S3 等其他 S3 兼容服务也可以，只需把 `S3_ENDPOINT` 换成对应服务的端点即可。

### 填到 Render（后端服务 → Environment）

```
STORAGE_DRIVER=s3
S3_ENDPOINT=https://<Account ID>.r2.cloudflarestorage.com
S3_BUCKET=heiqiaoba-images
S3_ACCESS_KEY=<Access Key ID>
S3_SECRET_KEY=<Secret Access Key>
S3_PUBLIC_URL=https://<你的R2公开域名>   # 例如 https://pub-xxx.r2.dev
```

重启服务后：

- 上传图片会写到 R2，返回 `https://...` 的公开 URL
- 图片管理页 `/write/images` 会列出 R2 桶里的文件
- Render 重新部署不再丢图

> `S3_PUBLIC_URL` 填桶的公开访问地址（开启 Public Access 后 Cloudflare 会给出 `https://pub-xxx.r2.dev` 这类域名，或绑定你自己的域名），**末尾不要带斜杠**。后端代码会自动拼上文件名，例如 `https://images.example.com/uuid.png`。

> ⚠️ 改图片存储配置后需要**重启 Render 服务**（改环境变量会自动触发重启）。之前存在本地 `uploads/` 里的旧图片不会自动迁移到 R2，如需保留请手动下载后重新上传；不介意旧文章图片的话忽略即可。

## 三、管理员 Agent 演示浮窗（未配 Key 用 mock，配 Key 切真实模型）

浮窗只在 `/write/*` 管理端、且当前登录用户 `role=admin` 时显示；前台访客与只读体验账号完全看不到，接口 `/api/v1/agent/chat` 也由 `requireAdmin` 守卫。

### 默认状态（不用配任何环境变量）

- `ENABLE_AGENT` 默认 `true`，`ENABLE_AGENT_LLM` 默认 `true`；未配置 `LLM_API_KEY` → 使用本地确定性 mock 模型。
- 无需 API Key、无需数据库迁移、无需改 Worker；可直接在管理端体验 SSE 流式输出、工具调用与写操作二次确认全流程。
- 想关闭浮窗：后端设 `ENABLE_AGENT=false`，或前端构建时设 `VITE_ENABLE_AGENT=false`。

### 切换到真实模型（DeepSeek）

在后端环境变量（本地 `backend/.env` 或 Render → Environment）增加：

```env
ENABLE_AGENT=true
LLM_BASE_URL=https://api.deepseek.com/v1
LLM_API_KEY=<你的 DeepSeek API Key>
LLM_MODEL=deepseek-chat
```

只需设置 `LLM_API_KEY`，重启后端后浮窗顶部标签就会从「Mock 模型」变为「真实模型」；`ENABLE_AGENT_LLM=false` 可在有 Key 时强制回退 mock。可换用任何 OpenAI 兼容的 `LLM_BASE_URL` / `LLM_MODEL`。Key 只保存在后端，不下发到浏览器。

> 对话历史保存在本机浏览器的 `localStorage`（按用户隔离，最多 20 个会话），Agent 对话本身**不写数据库**；后端进程内存另存活跃会话与待确认令牌（24 小时 / 5 分钟过期）。Render 重启或多实例切换后，前端会携带历史摘要重建会话，写操作的 HMAC 签名确认令牌自包含参数、可凭历史一次性恢复确认，因此不会因重启卡在确认弹窗；若需跨实例严格一次性消费，则需外置共享存储。写操作仍走现有 REST 路由的权限守卫与审计钩子。

## 四、用 DSH 作为客户端测试（本地 MCP，不经过网站浮窗）

`backend/src/agent/mcp-server.ts` 是一个 stdio MCP 服务器，直接把 [agent/registry.ts](../backend/src/agent/registry.ts) 的 29 个工具暴露给 DSH；DSH 用自己的模型调用真实 REST 路由（`/api/v1/*`），因此**不需要给网站后端配 LLM API Key**，也不经过网页浮窗的 mock 决策器。网站浮窗的 mock/真实模型开关保持独立，见上一节。

默认只开放 13 个只读工具；`BLOG_MCP_ENABLE_WRITE=true` 才开放 16 个写/删除工具。管理员会话由 MCP 服务器自行登录 `POST /api/auth/sign-in/email` 取得（凭据不写进 DSH 配置），所以必须先起本地后端并用 `pnpm create-admin` 建好管理员账号。

在 `backend/.env` 增加：

```env
BLOG_MCP_BASE_URL=http://localhost:3100
BLOG_MCP_EMAIL=<管理员邮箱>
BLOG_MCP_PASSWORD=<管理员密码>
# BLOG_SESSION_COOKIE=better-auth.session_token=...  # 也可直接复用浏览器里的管理员 Cookie
# BLOG_MCP_ENABLE_WRITE=true                          # 默认 false，只开放只读工具
```

自动登录会带 `Origin: CORS_ORIGIN` 通过 Better Auth 的可信来源校验；改完 `backend/.env` 后需让 DSH 重启该 MCP 子进程才会读到新凭据。

在 DSH 的 `~/.dsh/profiles/desktop/cordis.patch.yml` 追加一行（热重载即生效，工具按需加载）：

```yaml
- insert:
    - id: mcp-server-heiqiaoba-local
      name: '@deepseek-ai/dsh-mcp-manager/server'
      config:
        serverName: heiqiaoba
        transport: stdio
        command: /Users/a1-6/myProject/HeiQiaoBa-personal-site/backend/node_modules/.bin/tsx
        args: ['src/agent/mcp-server.ts']
        cwd: /Users/a1-6/myProject/HeiQiaoBa-personal-site/backend
        env:
          BLOG_MCP_ENABLE_WRITE: 'false'
        toolLoading: on-demand
```

在 DSH 对话里用 `mcp__heiqiaoba__load_tools` 加载工具后即可发问，例如「查询站点配置」「列出最近文章」。需要试写/删除工具时把 `BLOG_MCP_ENABLE_WRITE` 改为 `true`（同时 `backend/.env` 配好管理员凭据），注意这会真实改动本地数据库。

## 验证清单

- [ ] 用管理员账号进入 `/write`，右下角出现助手浮窗；发送「查询标签」能看到工具卡片与结果
- [ ] 发送「删除文章 <ID>」时先弹确认卡片，点取消后数据不变，点确认后才执行
- [ ] `GET /api/v1/public-config` 返回 giscus 配置，文章页底部有评论区
- [ ] 后台上传一张图片 → 图片 URL 是 `https://` 开头（R2 域名），刷新页面图片还在
- [ ] Render 手动重新部署一次 → 图片管理里图片仍在
- [ ] 写笔记时「封面图」下拉框能列出刚上传的图片，保存后首页卡片显示该封面图
- [ ] `curl -s https://<你的域名>/notes/<slug> | grep og:image` 能看到封面图地址（动态预渲染生效）
