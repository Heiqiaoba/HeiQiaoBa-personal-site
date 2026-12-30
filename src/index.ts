/**
 * Cloudflare Worker（静态前端 + 同源反向代理 + 文章页动态预渲染）。
 *
 * 该 Worker 不处理业务逻辑，只做三件事：
 * 1. 命中静态资源（frontend/dist 里的文件）时由 Cloudflare 直接返回；
 * 2. /api、/uploads、/feed.xml 这些请求代理到 Render 后端；
 * 3. /notes/:slug 请求在返回 index.html 前注入文章的 title/description/OG/JSON-LD，
 *    让不执行 JS 的社交爬虫（微信/微博/Twitter）和搜索引擎也能拿到完整 meta。
 *
 * 为什么用 Worker 动态注入而不是构建时预渲染：
 * - 本站前端部署在 Cloudflare Workers Builds，构建环境没有数据库凭据，
 *   无法在 build 阶段遍历所有文章 slug；
 * - 后端 Render 免费层会休眠，构建时回源既慢又不可靠；
 * - 动态注入对新发布的文章立即生效，无需重新构建前端。
 * 边缘缓存 5 分钟，避免每次请求都唤醒后端。
 *
 * 为什么用 Worker 代理而不是让前端直连后端：
 * 本站认证用 HttpOnly Cookie + SameSite=Lax，前端在 pages.dev/workers.dev、
 * API 在 onrender.com 属于跨域，Cookie 不会带，会出现「登录成功但马上掉线」。
 * 代理后浏览器全程只认自己的域名，Cookie 正常。
 *
 * BACKEND_URL 写在 wrangler.jsonc 的 vars 里，随每次部署自动生效。
 */

interface Env {
  ASSETS: Fetcher;
  BACKEND_URL: string;
}

type NoteMeta = {
  slug: string;
  title: string;
  summary: string;
  coverImage?: string;
  status: string;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** 需要转发到后端的路径前缀（精确路径在下方单独处理） */
const PROXY_PREFIXES = ['/api', '/uploads/'];
/** 精确匹配才转发的路径：RSS / 站点地图 / robots（均由后端动态生成） */
const PROXY_EXACT = new Set(['/feed.xml', '/sitemap.xml', '/robots.txt']);
/** 文章详情路由：/notes/<slug>（slug 只允许小写字母、数字、连字符） */
const NOTE_PATH = /^\/notes\/([a-z0-9-]+)$/;

function backendOrigin(env: Env): string {
  return (env.BACKEND_URL || '').replace(/\/+$/, '');
}

/** HTML 文本转义，防止文章标题/摘要里的引号破坏 meta 标签 */
function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

/**
 * 从后端公开接口取文章元数据。
 * 不传 visitorId：后端只有收到 visitorId 才会计阅读量，避免预渲染污染统计数据。
 * 边缘缓存 5 分钟：Render 免费层休眠时，首次请求会慢，后续走缓存。
 */
async function fetchNoteMeta(slug: string, backend: string): Promise<NoteMeta | null> {
  if (!backend) return null;
  try {
    const init: RequestInit & { cf?: { cacheTtl: number; cacheEverything: boolean } } = {
      headers: { Accept: 'application/json' },
      cf: { cacheTtl: 300, cacheEverything: true },
    };
    const res = await fetch(`${backend}/api/v1/notes/${encodeURIComponent(slug)}`, init);
    if (!res.ok) return null;
    const note = (await res.json()) as NoteMeta;
    // 草稿可能因为接口差异返回，这里再兜底校验一次，确保只对已发布文章注入
    return note?.status === 'published' ? note : null;
  } catch {
    return null; // 后端不可用时静默降级为 SPA 外壳
  }
}

/** 生成要注入到 <head> 的 meta 片段 */
function buildNoteHead(siteOrigin: string, note: NoteMeta): string {
  const title = `${note.title} · 黑巧巴笔记`;
  const description = note.summary || '黑巧巴笔记 —— 记录想法、项目与日常的安静角落。';
  const pageUrl = `${siteOrigin}/notes/${encodeURIComponent(note.slug)}`;
  const image = note.coverImage
    ? note.coverImage.startsWith('http')
      ? note.coverImage
      : new URL(note.coverImage, siteOrigin).toString()
    : '';

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: note.title,
    description,
    datePublished: note.publishedAt ?? note.createdAt,
    dateModified: note.updatedAt,
    author: { '@type': 'Person', name: '黑巧巴' },
    mainEntityOfPage: pageUrl,
    ...(image ? { image } : {}),
  };

  return [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    '<meta property="og:type" content="article">',
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    `<meta property="og:url" content="${escapeHtml(pageUrl)}">`,
    image ? `<meta property="og:image" content="${escapeHtml(image)}">` : '',
    image ? `<meta name="twitter:image" content="${escapeHtml(image)}">` : '',
    '<meta name="twitter:card" content="summary_large_image">',
    `<link rel="canonical" href="${escapeHtml(pageUrl)}">`,
    `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`,
  ]
    .filter(Boolean)
    .join('\n    ');
}

/** 把文章 meta 注入 index.html：替换 title/description/canonical，追加 OG 与 JSON-LD */
function injectNoteHead(html: string, head: string): string {
  const newTitle = head.match(/<title>[\s\S]*?<\/title>/i)?.[0] ?? '';
  let out = html.replace(/<title>[\s\S]*?<\/title>/i, () => newTitle);
  // 移除外壳里通用的 description / canonical，避免爬虫读到两份
  out = out.replace(/<meta name="description"[^>]*>/i, '');
  out = out.replace(/<link rel="canonical"[^>]*>/i, '');
  const rest = head.replace(/<title>[\s\S]*?<\/title>/i, '');
  return out.replace('</head>', () => `    ${rest}\n  </head>`);
}

/** 文章详情页：返回带完整 meta 的 HTML，爬虫无需执行 JS 即可读取 */
async function prerenderNote(request: Request, env: Env, slug: string): Promise<Response> {
  const backend = backendOrigin(env);
  const note = await fetchNoteMeta(slug, backend);
  if (!note) return env.ASSETS.fetch(request); // 文章不存在/草稿/后端不可用 → 走原 SPA

  const shell = await env.ASSETS.fetch(new Request(new URL('/index.html', request.url)));
  if (!shell.ok) return env.ASSETS.fetch(request);

  const html = injectNoteHead(await shell.text(), buildNoteHead(new URL(request.url).origin, note));
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=300',
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // 文章详情预渲染：必须在代理判断之前处理（/notes/* 不属于代理前缀）
    const noteMatch = NOTE_PATH.exec(url.pathname);
    if (noteMatch) {
      return prerenderNote(request, env, decodeURIComponent(noteMatch[1]!));
    }

    const isProxyRoute =
      PROXY_PREFIXES.some((prefix) => url.pathname.startsWith(prefix)) ||
      PROXY_EXACT.has(url.pathname);

    if (isProxyRoute) {
      const backend = backendOrigin(env);
      if (!backend) {
        return new Response('BACKEND_URL is not configured', { status: 500 });
      }

      const target = new URL(url.pathname + url.search, backend);
      const proxyRequest = new Request(target.toString(), request);
      // 剥离 Agent 内部调用令牌，禁止外部客户端注入以污染审计来源
      proxyRequest.headers.delete('x-agent-internal-token');
      // Host 头必须是后端域名，否则 Render 无法路由到正确的服务
      proxyRequest.headers.set('Host', new URL(backend).host);

      try {
        return await fetch(proxyRequest);
      } catch {
        return new Response('Backend unavailable', { status: 502 });
      }
    }

    // 其余请求交给静态资源（SPA 路由：未命中文件时返回 index.html）
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
