# 健康检查与告警（UptimeRobot）/ Health checks & alerting

> 后端挂了能第一时间知道，而不是等访客反馈。免费方案：UptimeRobot 50 个监控位、5 分钟间隔、邮件告警。

## 一、为什么需要 / Why

- 已有保活（cron-job.org 每 10 分钟 ping），但那只是"防止休眠"，**不会告诉你服务是否真的健康**
- Render 偶尔会部署失败或卡死；数据库连接池打满、内存溢出等问题只有持续监控才能发现
- UptimeRobot 免费层完全够个人站用，无需绑卡

## 二、配置步骤（约 5 分钟）/ Setup

1. 注册 https://uptimerobot.com（免费 50 个 monitor）
2. **Add New Monitor**：
   - Monitor Type: **HTTP(s)**
   - Friendly Name: `HeiQiaoBa Backend`
   - URL: `https://heiqiaoba-personal-site.onrender.com/api/v1/health`
   - Monitoring Interval: **5 minutes**（免费层最小间隔）
3. 点 **Create Monitor** 保存
4. 配置告警通知：
   - 页面右上角头像 → **Settings → Alert Contacts** → 添加邮箱（或 Telegram / Webhook）
   - 在 monitor 的 Edit 里勾选刚加的 Alert Contact
5. （可选）再加一个前端监控：
   - URL: `https://heiqiaoba-personal-site.a634086776.workers.dev/`
   - 这样前端挂了（如 Workers 故障）也会收到通知

## 三、告警规则 / Alerts

- UptimeRobot 默认：连续探测失败即告警（Down），恢复时发 Up 通知
- 建议：告警邮箱选**手机能收到推送的**（QQ 邮箱 App / Gmail），否则邮件容易忽略
- Telegram 通知更即时：Settings → Alert Contacts → Add → Telegram，按引导授权 bot

## 四、判断"真挂了"还是"误报" / Triage

`/api/v1/health` 返回 `{"status":"ok",...}` 即健康。收到 Down 告警后按序排查：

1. 打开 https://dashboard.render.com 看服务状态与最近 Deploy 日志
   - Deploy 失败 → 看 build 日志，常见原因是迁移失败或环境变量校验不过
2. Render 日志里搜 `Environment validation failed` / `Failed query` —— 前者通常是环境变量缺失，后者是数据库问题（去 Neon 控制台看）
3. 如果 Render 显示 Running 但 health 超时，多半是免费层冷启动（等 1~2 分钟会自动恢复，UptimeRobot 会在恢复时发 Up 通知）
4. 数据库问题：Neon 免费层有连接数上限，确认 `DB_POOL_MAX` 没被调大（保持 5）

## 五、注意事项 / Notes

- **GitHub Actions 保活任务**：`.github/workflows/keep-alive.yml` 每 10 分钟请求 `/api/v1/health`。curl 超时/连接失败（冷启动慢）仅警告不失败；但服务器**明确返回非 2xx**（如 500/502/404）会让 job 失败，GitHub 会给仓库管理员发送失败通知（需在仓库 Settings → Notifications 开启 Actions 邮件通知）。这与 UptimeRobot 互补：一个在 CI 侧告警，一个在监控平台侧告警。
- 保活 ping（cron-job.org）与 UptimeRobot 监控是**两回事**：前者防休眠，后者报健康。两个都留着
- UptimeRobot 的探测请求不会计阅读量（health 接口不走埋点）
- 免费层 5 分钟间隔意味着最多 5 分钟的故障盲区；个人站可接受。要秒级告警得用付费方案（Better Stack / Checkly）
