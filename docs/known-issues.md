# 已知问题与待办（2026-11-27）

> 记录当前线上版本遗留的小问题，按优先级排列。代码已推送，等待后续处理。

## P0：功能未生效

### 1. 操作审计日志 —— ✅ 已验证修复（2026-11-28）

代码已修复（提交 `6fd374a`，`startsWith('/admin/')` → `includes('/admin/')`），线上实测：

```
POST /api/v1/admin/permissions → 200
GET  /api/v1/admin/audit-logs → [{action:"POST /api/v1/admin/permissions", actorEmail:"admin@...", ...}]
```

记录包含操作人、时间、操作路径与状态码，功能正常。测试权限 `audit:verify` 与 `audit:probe2` 已清理。

## P1：待完善的小问题

### 2. Giscus 评论未启用 —— 📖 配置指南已就绪

**现象**：详情页没有评论区（未配置时静默隐藏，属预期行为）。

**处理**：完整步骤见 [`docs/optional-setup.md`](optional-setup.md) 第一节。在 https://giscus.app 生成 4 个值，填 Render 环境变量 `GISCUS_*` 并重启即可，前端无需重新构建。

### 3. 图片仍存本地（R2 未配置）—— 📖 配置指南已就绪

**现象**：`uploads/` 在 Render 容器内，重新部署/重启后图片会丢。

**原因**：`S3Storage` 已实现，但未填 `STORAGE_DRIVER=s3` 和 5 个 `S3_*` 环境变量，默认仍走 `local`。

**处理**：完整步骤见 [`docs/optional-setup.md`](optional-setup.md) 第二节（含 R2 建桶、API Token、环境变量）。

### 4. 埋点看板重复文案 —— ✅ 已处理

看板顶部重复的 usage 行已移除，并清理了对应 i18n key。

## P2：已知限制（非 bug）

- **workers.dev 从我本地网络超时**：验证时我这边 curl 到 `*.workers.dev` 经常超时，是网络环境问题，用户浏览器正常。所有线上验证均以 Render 直连地址为准。
- **Render 免费层冷启动**：GitHub Actions 定时经实测限流严重（57 小时仅 7 次），**不可靠**。已改用 cron-job.org 外部定时（见 `docs/deploy-free.md`）；前端唤醒提示作为兜底（90 秒）。GitHub workflow 保留但只作补充，已改为超时不失败。
- **管理员密码**：管理员账号密码由部署者在部署后自行设置与保管，仓库不记录任何真实凭据。若历史文档/提交中曾出现疑似真实密码，视为已泄露：在 Better Auth 中改密并轮换 `BETTER_AUTH_SECRET`（旧会话随即失效），必要时在 Neon 执行 `DELETE FROM sessions` 强制全量下线。示例占位符见 `backend/.env.example`。
- **审计测试数据**：线上测试权限 `audit:probe` / `audit:verify` / `audit:probe2` 已全部清理，权限表剩 18 个正常项；审计日志表保留 2 条验证记录，属正常历史。本地测试库有 `test_guest` 角色。
- **旧 roadmap 已过时**：`docs/roadmap.md` 第六节仍说 sitemap 是静态的，实际已在提交 `2a688a4` 改为后端动态生成。

## 最近相关提交

| 提交 | 内容 |
|---|---|
| `baa7747` | 审计日志已验证修复并记录 |
| `6fd374a` | 修复审计钩子路径匹配（已验证生效） |
| `f5c8b28` | 修复 public-config 挂载路径（已验证 200） |
| `f62da41` | S3/R2 存储、埋点清理、审计日志、新权限 |
| `3a7ae5d` | 阅读量去重、运行时评论配置、收藏、搜索高亮 |
| `2a688a4` | 动态 sitemap / robots |
