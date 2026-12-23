/**
 * HeiQiaoBa 博客 MCP Server（stdio）
 *
 * 只提供只读能力，只暴露已发布文章，不接触草稿、后台与写接口。
 * 启动后由 Claude / Cursor 等 MCP Host 通过 stdio 拉起并调用。
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { loadNotes, type BlogNote, type DataStatus } from './data.js';

const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function brief(note: BlogNote) {
  return {
    title: note.title,
    slug: note.slug,
    url: note.url,
    summary: note.summary,
    tags: note.tags,
    series: note.series,
    publishedAt: note.publishedAt,
    viewCount: note.viewCount,
    likeCount: note.likeCount,
  };
}

/** 仅当关键词命中正文（而非标题/摘要/标签）时，给一段上下文片段 */
function excerptOf(note: BlogNote, kw: string): string | undefined {
  const meta = [note.title, note.summary, note.series, ...note.tags].join(' ').toLowerCase();
  if (meta.includes(kw) || !note.content) return undefined;
  const idx = note.content.toLowerCase().indexOf(kw);
  if (idx < 0) return undefined;
  const start = Math.max(0, idx - 40);
  const end = Math.min(note.content.length, idx + kw.length + 60);
  return note.content.slice(start, end).replace(/\s+/g, ' ').trim();
}

function jsonResult(payload: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }] };
}

function errorResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: `读取博客数据失败：${message}` }],
  };
}

function countBy(notes: BlogNote[], pick: (note: BlogNote) => string[]) {
  const map = new Map<string, number>();
  for (const note of notes) {
    for (const value of new Set(pick(note))) {
      if (!value) continue;
      map.set(value, (map.get(value) ?? 0) + 1);
    }
  }
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));
}

export function createBlogMcpServer() {
  const server = new McpServer({
    name: 'heiqiaoba-blog',
    version: '1.0.0',
  });

  server.registerTool(
    'search_notes',
    {
      title: '搜索博客文章',
      description:
        '按关键词搜索黑巧巴笔记中已发布文章的标题、摘要、标签、系列与正文，返回真实标题和可访问链接。',
      inputSchema: { keyword: z.string().min(1).max(100).describe('搜索关键词，如 Cloudflare、权限、部署') },
      annotations: readOnly,
    },
    async ({ keyword }) => {
      try {
        const { notes, status }: { notes: BlogNote[]; status: DataStatus } = await loadNotes();
        const kw = keyword.trim().toLowerCase();
        const matched = notes
          .filter((n) =>
            [n.title, n.summary, n.series, ...n.tags, n.content].join(' ').toLowerCase().includes(kw),
          )
          .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
          .slice(0, 10);
        return jsonResult({
          tool: 'search_notes',
          source: status.source,
          keyword,
          total: matched.length,
          notes: matched.map((n) => {
            const excerpt = excerptOf(n, kw);
            return excerpt ? { ...brief(n), excerpt } : brief(n);
          }),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'list_notes_by_tag',
    {
      title: '按标签列出文章',
      description: '列出黑巧巴笔记中某个标签下的全部已发布文章，附真实链接。',
      inputSchema: { tag: z.string().min(1).max(30).describe('标签名，如 随笔、部署、数字花园') },
      annotations: readOnly,
    },
    async ({ tag }) => {
      try {
        const { notes, status } = await loadNotes();
        const target = tag.trim();
        const matched = notes
          .filter((n) => n.tags.some((t) => t.toLowerCase() === target.toLowerCase()))
          .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''));
        return jsonResult({
          tool: 'list_notes_by_tag',
          source: status.source,
          tag: target,
          total: matched.length,
          notes: matched.map(brief),
          availableTags: matched.length === 0 ? countBy(notes, (n) => n.tags).slice(0, 15) : undefined,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'note_stats',
    {
      title: '博客内容盘点',
      description: '统计黑巧巴笔记已发布文章总数、标签分布、系列分布与最新文章，用于盘点内容方向。',
      inputSchema: {},
      annotations: readOnly,
    },
    async () => {
      try {
        const { notes, status } = await loadNotes();
        const latest = [...notes]
          .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
          .slice(0, 5)
          .map(brief);
        return jsonResult({
          tool: 'note_stats',
          source: status.source,
          totalNotes: notes.length,
          tags: countBy(notes, (n) => n.tags),
          series: countBy(notes, (n) => (n.series ? [n.series] : [])),
          latestNotes: latest,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  return server;
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  const server = createBlogMcpServer();
  await server.connect(new StdioServerTransport());
}
