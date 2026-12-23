/**
 * 博客数据源：只读，只暴露已发布文章。
 *
 * 两种模式：
 * - local（默认）：解析仓库内 docs/diary/*.md 的 frontmatter，离线可跑，便于本地演示
 * - api：配置 BLOG_API_URL 后，读取博客公开 GET /notes 接口（例如 http://localhost:3100/api/v1）
 */
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export interface BlogNote {
  slug: string;
  title: string;
  summary: string;
  content: string;
  tags: string[];
  series: string;
  publishedAt: string | null;
  viewCount: number;
  likeCount: number;
  url: string;
}

export interface DataStatus {
  source: 'local-diary' | 'public-api';
  detail: string;
  count: number;
}

const DEFAULT_SITE_URL = 'https://heiqiaoba-personal-site.a634086776.workers.dev';
const DIARY_DIR = fileURLToPath(new URL('../../docs/diary', import.meta.url));

function siteUrl(): string {
  return (process.env.BLOG_SITE_URL ?? DEFAULT_SITE_URL).replace(/\/+$/, '');
}

function toNote(raw: {
  slug?: unknown;
  title?: unknown;
  summary?: unknown;
  content?: unknown;
  tags?: unknown;
  series?: unknown;
  publishedAt?: unknown;
  viewCount?: unknown;
  likeCount?: unknown;
}): BlogNote | null {
  const slug = typeof raw.slug === 'string' ? raw.slug.trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!slug || !title) return null;
  return {
    slug,
    title,
    summary: typeof raw.summary === 'string' ? raw.summary.trim() : '',
    content: typeof raw.content === 'string' ? raw.content : '',
    tags: Array.isArray(raw.tags) ? raw.tags.filter((t): t is string => typeof t === 'string') : [],
    series: typeof raw.series === 'string' ? raw.series.trim() : '',
    publishedAt: typeof raw.publishedAt === 'string' ? raw.publishedAt : null,
    viewCount: typeof raw.viewCount === 'number' ? raw.viewCount : 0,
    likeCount: typeof raw.likeCount === 'number' ? raw.likeCount : 0,
    url: `${siteUrl()}/notes/${encodeURIComponent(slug)}`,
  };
}

function parseScalar(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** 解析 Markdown frontmatter（本仓库日记为简单 YAML 子集：标量 + tags 数组） */
function parseFrontmatter(markdown: string): Record<string, string> {
  const lines = markdown.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return {};
  const result: Record<string, string> = {};
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '---') break;
    const sep = line.indexOf(':');
    if (sep <= 0) continue;
    result[line.slice(0, sep).trim()] = line.slice(sep + 1).trim();
  }
  return result;
}

/** 去掉 frontmatter，返回正文（用于关键词搜索） */
function bodyOf(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return markdown;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') return lines.slice(i + 1).join('\n');
  }
  return markdown;
}

function parseTagList(value: string | undefined): string[] {
  if (!value) return [];
  const inner = value.trim().replace(/^\[/, '').replace(/\]$/, '');
  return inner
    .split(',')
    .map((tag) => parseScalar(tag))
    .filter(Boolean);
}

async function loadFromDiary(dir: string): Promise<BlogNote[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.md')).sort();
  const notes: BlogNote[] = [];
  for (const file of files) {
    const markdown = await readFile(`${dir}/${file}`, 'utf8');
    const fm = parseFrontmatter(markdown);
    if (fm.status && fm.status !== 'published') continue;
    const note = toNote({
      slug: fm.slug ?? file.replace(/\.md$/, ''),
      title: fm.title,
      summary: fm.summary,
      content: bodyOf(markdown),
      tags: parseTagList(fm.tags),
      series: fm.series,
      publishedAt: fm.publishedAt ?? null,
    });
    if (note) notes.push(note);
  }
  return notes;
}

let apiCache: { at: number; notes: BlogNote[] } | null = null;

async function loadFromApi(baseUrl: string): Promise<BlogNote[]> {
  if (apiCache && Date.now() - apiCache.at < 5 * 60 * 1000) return apiCache.notes;
  const url = `${baseUrl.replace(/\/+$/, '')}/notes?page=1&pageSize=100`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`博客公开接口返回 ${res.status}: ${url}`);
  const body = (await res.json()) as { items?: unknown[] };
  const notes = (body.items ?? [])
    .map((item) => toNote(item as Record<string, unknown>))
    .filter((n): n is BlogNote => n !== null);
  apiCache = { at: Date.now(), notes };
  return notes;
}

export async function loadNotes(): Promise<{ notes: BlogNote[]; status: DataStatus }> {
  const apiUrl = process.env.BLOG_API_URL?.trim();
  if (apiUrl) {
    const notes = await loadFromApi(apiUrl);
    return {
      notes,
      status: { source: 'public-api', detail: apiUrl, count: notes.length },
    };
  }
  const diaryDir = process.env.BLOG_DIARY_DIR?.trim() || DIARY_DIR;
  const notes = await loadFromDiary(diaryDir);
  return {
    notes,
    status: { source: 'local-diary', detail: diaryDir, count: notes.length },
  };
}
