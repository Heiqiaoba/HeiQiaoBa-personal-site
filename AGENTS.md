# AI 协作规范（AGENTS.md）

> 本文件供 AI 助手与人类协作者共同遵守。修改代码前请先阅读；提交代码时必须遵循以下规范。

## Commit Message 规范（中英双语，强制）

每条提交信息必须是**中英双语**，格式如下：

```
<type>: <中文一句话概述> / <English one-line summary>

[可选的正文，同样中英对照；每条要点一行]
```

### 规则

1. **type 使用英文约定词**：`feat` / `fix` / `docs` / `chore` / `refactor` / `test` / `perf` / `style`
2. **主题行**：中文在前，英文在后，用 ` / ` 分隔；两边说的是同一件事，不是逐字翻译
3. **主题行长度**：每边不超过 72 字符为宜，不加句号
4. **正文（可选）**：有多个改动点时用列表逐条说明，每条也保持中英对照；纯单一改动可不写正文
5. **引用文件/模块名时保持原样**（英文路径），不翻译

### 示例

```
feat: 文章封面图 + 文章页SEO动态预渲染 / Note cover image + runtime SEO prerender

- notes 表新增 cover_image 字段（含迁移）/ add cover_image column (migration included)
- Cloudflare Worker 对 /notes/:slug 注入 OG meta / Worker injects OG meta for /notes/:slug
- 编辑器支持选择已上传图片作封面 / editor can pick uploaded image as cover
```

```
fix: 修复审计钩子路径匹配 / fix audit hook path matching
```

### 禁止

- ❌ 只有中文没有英文（或反之）
- ❌ `update code` / `修改` 这类无信息量的主题行
- ❌ 一次提交混合多个不相关的改动（应拆分提交，每个 type 独立）

## 其它约定

- **分支**：功能开发在 `feature/<主题>` 分支进行，验证通过后 fast-forward 合并回 `main`
- **验证**：提交前必须通过 `pnpm typecheck`（前后端各自）、`pnpm test`、`pnpm build`
- **迁移**：改了 `backend/src/db/schema.ts` 必须用 `drizzle-kit generate` 生成迁移文件并随提交附带
- **契约**：改动笔记相关字段时，`backend/src/contract.ts` 与 `frontend/src/api/contract.ts` 两边同步
- **文档**：新增可选功能时在 `docs/optional-setup.md` 补配置说明；影响部署的改动更新 `docs/deploy-free.md`

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical triage roles map one-to-one to same-named GitHub labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

single-context: one root `GLOSSARY.md` plus `docs/adr/`. See `docs/agents/domain.md`.
