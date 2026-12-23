# heiqiaoba-blog MCP Server

给「黑巧巴笔记」装一个**供 AI 使用的标准插座**：独立 Node 22 小程序，通过 MCP 协议向 Claude / Cursor 暴露 3 个只读工具，让 AI 用自然语言查询博客里的真实文章与链接。

不改博客现有前后端代码，独立子目录，CI 不受影响。

## 快速开始

```bash
cd /Users/a1-6/myProject/HeiQiaoBa-personal-site/blog-mcp
pnpm install
pnpm build      # TypeScript -> dist/
pnpm check      # 本地 MCP 协议自检：initialize -> tools/list -> 三个 callTool
pnpm demo       # 三段面试演示分镜
```

## 接入 VS Code / Cursor / Claude Desktop

把 `mcp-config.example.json` 里的 `mcpServers` 整段复制进对应配置文件（路径按自己机器调整），然后**重启客户端**：

| 客户端 | 前置条件 | macOS 配置文件路径 |
|---|---|---|
| VS Code（Copilot Global，推荐） | VS Code 1.99+ 且登录 GitHub Copilot | `~/.copilot/mcp-config.json` |
| VS Code（工作区共享） | 同上，另需开启实验设置 `chat.mcp.workspaceRootConfig.enabled` | 项目根目录 `.mcp.json` |
| Cursor（全局） | — | `~/.cursor/mcp.json` |
| Cursor（项目级） | — | 项目根目录 `.mcp.json` |
| Claude Desktop | — | `~/Library/Application Support/Claude/claude_desktop_config.json` |

以上都用可移植的顶层 `mcpServers` 格式，即 `mcp-config.example.json` 原样可用。VS Code 旧格式 `.vscode/mcp.json` 使用顶层 `servers` 键，已标为 deprecated（Local harness 计划于 2027-02 移除），新配置建议用 `mcpServers`。

**偷懒做法**：VS Code 可在 `settings.json` 加 `"chat.mcp.discovery.enabled": true`，自动发现 Claude Desktop / Cursor 里已有的 MCP 配置，不必重复写。

配置中 `args` 指向编译后的 `dist/server.js`（需 Node 22 在 IDE 的 PATH 中）；如修改了 TS 源码需重新 `pnpm build`。

验证：
- VS Code：命令面板运行 `MCP: List Servers`，确认 `heiqiaoba-blog` 为 Running（可 `Show Output` 排查）；聊天切 **Agent** 模式，必要时在工具选择器启用这三个工具。
- 所有客户端：输入「我博客里跟 Cloudflare 有关的文章有哪些？」，展开工具调用，应能看到 `search_notes` 与真实文章链接。

## 三个只读工具

| 工具 | 入参 | 返回 |
|---|---|---|
| `search_notes` | `keyword`（标题/摘要/标签/系列/正文） | 最多 10 篇已发布文章，含标题、链接、摘要，正文命中时附 excerpt |
| `list_notes_by_tag` | `tag`（精确标签名） | 该标签下全部已发布文章；无结果时返回可选标签列表 |
| `note_stats` | 无 | 已发布文章总数、标签分布、系列分布、最新 5 篇 |

全部标注 `readOnlyHint: true`，只访问公开数据。

## 数据源

默认走 `local` 模式：解析 `../docs/diary/*.md` 的 frontmatter 与正文，自动跳过 `status: draft`，离线即可演示（当前 11 篇已发布）。

配置 `BLOG_API_URL` 后切到博客的**公开只读接口**，例如：

```bash
BLOG_API_URL=http://localhost:3100/api/v1 pnpm demo
```

或写进客户端配置的 `env`。接口为 `GET /notes?page=1&pageSize=100`（后端 `publicOnly=true` 只返回 published），结果内存缓存 5 分钟，超时 8 秒。

可选 `BLOG_SITE_URL` 控制返回文章链接的域名，默认 `https://heiqiaoba-personal-site.a634086776.workers.dev`。

## 安全边界

- **只读**：没有写接口，也不调用 `/admin/*`，不接触草稿、用户、会话、埋点数据
- **无凭据**：默认本地文件/公开接口，客户端配置里不放数据库密码或 API Key
- **可审计**：工具输入由 zod 校验长度；调用结果带 `source` 字段标明数据来源

## 演示话术（对应 `pnpm demo`）

1. 「我博客里跟 Cloudflare 有关的文章有哪些？」→ `search_notes`，给出真标题 + 可点链接 + 正文命中片段。关掉 MCP 后同一问题 AI 答不上来，对比最直观。
2. 「按标签帮我看看，我写得最多的是哪个方向？」→ `note_stats`，输出真实标签与系列分布。
3. 「给刚来我博客的读者挑 3 篇入门文章，附上链接。」→ 连续调用 `list_notes_by_tag` + `search_notes` 再筛选，演示 Agent 的多步自主调用。
