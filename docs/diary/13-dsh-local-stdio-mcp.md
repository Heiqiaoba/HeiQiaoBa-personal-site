---
title: 把个人博客接入 DSH：从 Copilot MCP 迁到本地 stdio 服务
slug: dsh-local-stdio-mcp
summary: 删掉独立的 blog-mcp 子项目，把博客的 29 个真实 REST 工具收进一份注册表，再用不到 300 行 stdio MCP 桥接给 DSH。
series: 博客搭建手记
tags: [技术, MCP, DSH, AI]
status: published
---

# 把个人博客接入 DSH：从 Copilot MCP 迁到本地 stdio 服务

我给自己写博客，也给自己写各种小工具。时间一长，一个很自然的需求就冒出来了：**让 AI 直接读我自己的文章**，别再每次都把链接和正文复制粘贴进对话框。

12 月 23 日，我做了第一版：一个独立的 `blog-mcp/` 子目录，给 VS Code Copilot / Cursor / Claude Desktop 提供 3 个只读工具。它能用，但五天后我把它整个删掉了，换成了一套接进 DSH 的本地 stdio 服务。

这篇记一下这次迁移：为什么换、换了什么、以及删掉一个能跑的项目反而让事情变简单了。

## 第一版：给 Copilot 装一个只读插座

当时的想法很克制：不改博客现有前后端，单独开一个目录，把 `docs/diary/*.md` 的 frontmatter 和正文解析出来，通过 MCP 协议暴露给客户端。

```json
{
  "mcpServers": {
    "heiqiaoba-blog": {
      "command": "node",
      "args": ["/Users/a1-6/myProject/HeiQiaoBa-personal-site/blog-mcp/dist/server.js"]
    }
  }
}
```

三个工具，全部只读：`search_notes`（按关键词搜标题、摘要、标签、正文）、`list_notes_by_tag`（按标签列文章）、`note_stats`（标签与系列分布）。配好 `BLOG_API_URL` 还能切到博客的公开接口，结果内存缓存 5 分钟。它还带了一个 `pnpm check` 协议自检和 `pnpm demo` 三段演示分镜，用来验证「关掉 MCP 之后 AI 就答不上来」这个对比。

这一版达到了它的目的，但用起来有三个别扭的地方：

- **两套工具定义**。它自己读 Markdown 或公开接口，和博客后端的真实 API 没有任何关系。等到我给后台做 Agent 浮窗时，又另写了一份工具清单，同一件事维护两遍。
- **一个独立项目的成本**。自己的 `package.json`、自己的 815 行 `pnpm-lock.yaml`、依赖 `@modelcontextprotocol/sdk`、改一行 TS 就要 `pnpm build` 出 `dist/server.js`，还要保证 IDE 的 PATH 里有 Node 22。
- **客户端不对**。配置是给 `~/.copilot/mcp-config.json`、Cursor、Claude Desktop 准备的，可我真正天天用来写博客、查数据的客户端是 DSH；而且只读三个查询，想让 AI 帮我核对草稿、看看埋点、甚至试着改一篇文章，都得另开一个入口。

## 转折点：博客自己已经有了一份工具清单

做后台管理员浮窗时，我在 `backend/src/agent/registry.ts` 里把博客的 REST API 声明成了一份工具注册表。每条工具长这样：

```ts
export type ToolSpec = {
  name: string
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  path: string                  // 含 /api/v1 前缀的完整路由
  permission?: string           // RBAC 权限码
  args: z.ZodObject<z.ZodRawShape>
  sideEffect: 'read' | 'write' | 'destructive'
  requireConfirm: boolean
  maxResponseChars: number
  timeoutMs: number
}
```

一共 29 条：从 `list_notes`、`get_note_by_slug`、`list_tags` 这些公开只读，到 `admin_list_notes`、`admin_dashboard`、`admin_audit_logs` 等管理端能力，再到 `admin_create_note`、`admin_delete_note` 这类写与删除操作。参数形状由 Zod 校验，权限码、结果截断长度、超时时间都挂在同一个对象上。

到这里就清楚了：**`registry.ts` 才是博客对 AI 能力的唯一真相来源**。`blog-mcp/` 里那三个手写的查询工具，其实是它的一个残缺子集。既然如此，正确做法不是再给 DSH 写第三个 MCP 服务器，而是删掉旧目录，给这份注册表加一层很薄的 stdio 适配器。

## 新方案：294 行 stdio 桥，不再有第二个项目

新文件是 `backend/src/agent/mcp-server.ts`，后端 `package.json` 加了一条 `mcp:dsh` 脚本直接跑 `tsx src/agent/mcp-server.ts`。它的职责只有一件：把 JSON-RPC 消息在 stdin/stdout 和真实 REST 路由之间翻译。

- **协议本身**：逐行读 stdin 的 JSON-RPC，逐行往 stdout 写响应（stdout 被协议独占，不能打日志）。支持 `initialize`（在 `2026-07-28`、`2025-11-25`、`2025-06-18`、`2024-11-05` 中协商版本，声明 `tools.listChanged`）、`ping`、`tools/list`、`tools/call` 和 `notifications/*`，并用一个 Promise 队列把请求串行化。
- **工具清单**：直接从 `TOOL_REGISTRY` 过滤生成。默认只开放 `sideEffect === 'read'` 的 **13 个只读工具**；只有显式设 `BLOG_MCP_ENABLE_WRITE=true`，才开放全部 **29 个**（含 16 个写/删除工具）。
- **调用链**：先用 `spec.args.safeParse` 校验参数，再替换路径参数、拼查询串或 JSON 请求体，最后发到 `BLOG_MCP_BASE_URL`（默认 `http://localhost:3100`）对应的 `/api/v1/*` 路由。响应按 `maxResponseChars` 截断，非 2xx 统一转成 `isError: true` 的文本返回。**全程不直连数据库**，Fastify 的 `requirePermission`、Zod 校验和 `onResponse` 审计钩子一个都不会被绕过。
- **管理员会话**：需要权限的工具调用前，用 `backend/.env` 里的 `BLOG_MCP_EMAIL` / `BLOG_MCP_PASSWORD` 登录 `POST /api/auth/sign-in/email`（带上 `Origin: CORS_ORIGIN` 通过 Better Auth 的可信来源校验），拿到 Cookie；也可以直接填 `BLOG_SESSION_COOKIE` 复用浏览器会话。401 时自动重登一次并重试。凭据只留在 `backend/.env`，不写进 DSH 的配置。
- **可测试性**：`createMcpHandler` 把协议处理抽成可注入 `fetchImpl` 与 `env` 的纯函数，`main()` 只在直接启动时才跑事件循环。`mcp-server.test.ts` 用 5 个用例覆盖了版本协商、13/29 工具开关、Cookie 透传、自动登录与错误返回。

握手完成后，服务器还会发一条 `notifications/tools/list_changed`，让客户端重拉工具目录——这样切换读写开关时，不必重装整个 DSH 连接。

## DSH 这边怎么接

DSH 的 `~/.dsh/profiles/desktop/cordis.patch.yml` 里加一行 server row：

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
        startupTimeoutMs: 35000
```

几个刻意的选择：

**`toolLoading: on-demand`**。29 个工具的 JSON Schema 如果每次请求都塞进工具列表，上下文开销不小。开了按需加载后，DSH 只在系统提示词里列出工具名和一句话描述，需要时由我调用 `mcp__heiqiaoba__load_tools` 把相关几个加载进来。这也是为什么在 DSH 会话里看到的是 `mcp__heiqiaoba__load_tools` 这一组工具，而不是一上来就摊开 29 个。

**server row 而不是写死在 manager 的 `servers` 字典里**。它是一个独立的 composition 条目，改配置只重启这一个子进程，patch 热重载即生效；`BLOG_MCP_ENABLE_WRITE` 从 `false` 改成 `true` 时，配合 `list_changed` 通知就能让新工具自动出现。

**DSH 用自带的模型**。这条链路完全不经过网站浮窗的 mock 决策器，也不需要给博客后端配 `LLM_API_KEY`。网页上的管理员浮窗和 DSH 的本地 stdio 服务是两扇独立的门，共用同一份工具注册表和同一套 REST 权限边界。

## 两版对照

| | Copilot MCP（旧） | DSH 本地 stdio（新） |
|---|---|---|
| 客户端配置 | `~/.copilot/mcp-config.json` 等 | DSH `cordis.patch.yml` server row |
| 工具来源 | 解析 `docs/diary/*.md` 或公开接口 | `backend/src/agent/registry.ts` 映射真实 `/api/v1/*` |
| 工具数量 | 3 个只读 | 默认 13 个只读，开启后 29 个 |
| 协议实现 | `@modelcontextprotocol/sdk` + `pnpm build` | 原生 JSON-RPC + `tsx` 直跑，无构建步骤 |
| 鉴权 | 无（公开数据） | Better Auth 管理员会话，凭据留在 `backend/.env` |
| 工具加载 | 客户端全量注入 | `toolLoading: on-demand` 按需加载 |
| 验证方式 | `pnpm check` / `pnpm demo` | Vitest `mcp-server.test.ts` |

删掉的 `blog-mcp/` 连同它的 815 行 lockfile，一共 1469 行；新增的桥接与测试约 420 行，而且和网站共用一份依赖与一份工具定义。

## 几个想明白的事

**别给同一件事造两份「真相」**。第一版为了「不动博客现有代码」而独立成目录，短期省事，长期却多了一个需要同步的工具清单。真正让人省心的不是隔离，而是让 MCP 只是一个薄薄的出口，工具、权限、参数校验都留在业务后端。

**stdio MCP 的协议比想象中小**。如果只是暴露工具，核心就是换行分隔的 JSON-RPC 加上 `initialize` / `tools/list` / `tools/call` 三个方法。手写不到 300 行就能测通；当然，如果以后要用到 resources、prompts 或 OAuth，再请回官方 SDK 也不迟。

**安全边界要放在后端，开关要放在最外面**。工具能不能执行，最终由 REST 路由自己的 `requirePermission` 决定；MCP 层再补一道默认只读的闸门，把写操作收在 `BLOG_MCP_ENABLE_WRITE=true` 后面。管理员密码放在本地 `.env` 而不是 DSH profile 里，配置可以随意抄给别人看。

**工具多了之后，按需加载不是优化而是必需**。3 个工具时全量塞进上下文无所谓，29 个工具时就是每轮都要付的固定成本。

这次迁移里最有成就感的一步，其实不是接上了 DSH，而是 `git rm -r blog-mcp/`：能跑的代码删掉之后，整个项目反而更干净了。

> 一个个人项目最舒服的状态，是每扇新开的门都通向同一个房间，而不是给每扇门都另盖一间屋子。
