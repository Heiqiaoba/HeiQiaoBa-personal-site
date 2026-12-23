/**
 * 本地 MCP 连接自检：启动 server 子进程，走完整 MCP 协议
 * （initialize → tools/list → tools/call）并校验三个工具返回真实数据。
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

const SERVER_ENTRY = fileURLToPath(new URL('./server.js', import.meta.url));
const EXPECTED_TOOLS = ['search_notes', 'list_notes_by_tag', 'note_stats'];

function textOf(result: unknown): string {
  const content = (result as { content?: unknown } | null)?.content;
  if (!Array.isArray(content)) return '';
  const first = content[0] as { type?: string; text?: string } | undefined;
  return first?.type === 'text' && typeof first.text === 'string' ? first.text : '';
}

async function main() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER_ENTRY],
    env: { ...process.env } as Record<string, string>,
  });
  const client = new Client({ name: 'heiqiaoba-local-check', version: '1.0.0' });

  try {
    await client.connect(transport);
    console.log('[1/4] MCP initialize + stdio 连接成功');

    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name);
    for (const expected of EXPECTED_TOOLS) {
      if (!names.includes(expected)) throw new Error(`缺少工具：${expected}`);
    }
    console.log(`[2/4] tools/list 成功，发现 ${names.length} 个只读工具：${names.join(', ')}`);

    const search = await client.callTool({
      name: 'search_notes',
      arguments: { keyword: 'Cloudflare' },
    });
    if (search.isError) throw new Error(textOf(search));
    const searchData = JSON.parse(textOf(search)) as { total: number; notes: { url: string }[] };
    if (searchData.total < 1) throw new Error('search_notes 未命中任何文章');
    console.log(`[3/4] search_notes("Cloudflare") → ${searchData.total} 篇，首条：${searchData.notes[0].url}`);

    const byTag = await client.callTool({
      name: 'list_notes_by_tag',
      arguments: { tag: '随笔' },
    });
    if (byTag.isError) throw new Error(textOf(byTag));
    const tagData = JSON.parse(textOf(byTag)) as { total: number };
    console.log(`[4/4] list_notes_by_tag("随笔") → ${tagData.total} 篇`);

    const stats = await client.callTool({ name: 'note_stats', arguments: {} });
    if (stats.isError) throw new Error(textOf(stats));
    const statsData = JSON.parse(textOf(stats)) as {
      totalNotes: number;
      tags: { name: string; count: number }[];
    };
    console.log(
      `      note_stats() → 共 ${statsData.totalNotes} 篇，${statsData.tags.length} 个标签，Top：${statsData.tags
        .slice(0, 3)
        .map((t) => `${t.name}(${t.count})`)
        .join(' / ')}`,
    );
    console.log('\n本地 MCP 协议连接校验通过。');
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error('本地 MCP 连接校验失败：', err);
  process.exitCode = 1;
});
