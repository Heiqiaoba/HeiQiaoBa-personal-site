# 可选功能配置指南（Giscus 评论 / R2 图片持久化）

> 这两项不影响站点基本功能，按需配置。只需在 **Render 后端环境变量**里填写，改完重启服务即可；前端无需重新构建。

## 一、开启 Giscus 评论

Giscus 把评论存到 GitHub Discussions，零数据库、免审核，免费。

### 步骤

1. 确保你的仓库 `Heiqiaoba/HeiQiaoBa-personal-site` 是**公开**的
2. 在仓库 Settings → Features 里勾选 **Discussions**
3. 打开 https://giscus.app ，按提示填写：
   - 语言选中文
   - 仓库填 `Heiqiaoba/HeiQiaoBa-personal-site`
   - 页面与 Discussion 的映射选 ** Discussion 的标题包含 page 的 `<title>` **（或 "Specific discussion" 按 slug——本项目按 slug 映射，选 `specific` 更准确）
   - Category 选一个（如 `Announcements`）
4. 页面底部会生成 4 个值，复制：`repo`、`repo-id`、`category`、`category-id`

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
3. 记下：
   - **Account ID**（R2 页面右侧）
   - 桶名
4. 创建 API Token：R2 → **Manage R2 API Tokens** → Create token，权限选 **Object Read & Write**，只选这个桶
5. 记下 Access Key ID 与 Secret Access Key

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

> `S3_PUBLIC_URL` 填桶的公开访问地址（开启 Public Access 后 Cloudflare 会给出 `https://pub-xxx.r2.dev` 这类域名，或绑定你自己的域名）。

## 验证清单

- [ ] `GET /api/v1/public-config` 返回 giscus 配置，文章页底部有评论区
- [ ] 后台上传一张图片 → 图片 URL 是 `https://` 开头（R2 域名），刷新页面图片还在
- [ ] Render 手动重新部署一次 → 图片管理里图片仍在
