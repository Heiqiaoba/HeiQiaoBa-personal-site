/**
 * 面试演示脚本：通过真实 MCP 协议调用 blog-mcp，输出三段分镜。
 * 运行：pnpm demo （可选环境变量 BLOG_API_URL=http://localhost:3100/api/v1 切到线上公开接口）
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

const SERVER_ENTRY = fileURLToPath(new URL('../dist/server.js', import.meta.url));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function textOf(result) {
  const first = result?.content?.[0];
  return first?.type === 'text' ? first.text : '';
}

function parse(result) {
  const text = textOf(result);
  if (result?.isError) throw new Error(text);
  return JSON.parse(text);
}

function logTool(name, args) {
  console.log(`  [调用工具] ${name}(${JSON.stringify(args)})`);
}

/** 按中文占 2 列、ASCII 占 1 列补齐，保证终端对齐 */
function padWide(str, width) {
  const used = [...str].reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? 2 : 1), 0);
  return str + ' '.repeat(Math.max(0, width - used));
}

async function scene(client, index, title, userPrompt, run) {
  console.log(`\n${'='.repeat(64)}`);
  console.log(`分镜 ${index}：${title}`);
  console.log(`用户：${userPrompt}`);
  console.log(`${'-'.repeat(64)}`);
  await pause(350);
  await run();
  await pause(350);
}

async function main() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER_ENTRY],
    env: { ...process.env },
  });
  const client = new Client({ name: 'heiqiaoba-demo', version: '1.0.0' });
  await client.connect(transport);

  try {
    const { tools } = await client.listTools();
    console.log('已连接 heiqiaoba-blog MCP Server（只读）');
    console.log(`可用工具：${tools.map((t) => t.name).join(' · ')}`);

    await scene(client, 1, '按关键词查文章', '我博客里跟 Cloudflare 有关的文章有哪些？', async () => {
      logTool('search_notes', { keyword: 'Cloudflare' });
      const data = parse(
        await client.callTool({ name: 'search_notes', arguments: { keyword: 'Cloudflare' } }),
      );
      console.log(`  [返回] ${data.total} 篇已发布文章（数据源：${data.source}）`);
      for (const note of data.notes) {
        console.log(`  - ${note.title}`);
        console.log(`    ${note.url}`);
        if (note.excerpt) console.log(`    正文命中：…${note.excerpt}…`);
      }
    });

    await scene(client, 2, '盘点内容方向', '按标签帮我看看，我写得最多的是哪个方向？', async () => {
      logTool('note_stats', {});
      const data = parse(await client.callTool({ name: 'note_stats', arguments: {} }));
      console.log(`  [返回] 共 ${data.totalNotes} 篇已发布文章`);
      console.log('  标签分布：');
      for (const tag of data.tags.slice(0, 8)) {
        console.log(`    ${padWide(tag.name, 14)} ${tag.count}`);
      }
      console.log('  系列分布：');
      for (const s of data.series) console.log(`    ${padWide(s.name, 18)} ${s.count}`);
    });

    await scene(
      client,
      3,
      '多步自主组合（Agent 编排）',
      '给刚来我博客的读者挑 3 篇入门文章，附上链接。',
      async () => {
        logTool('list_notes_by_tag', { tag: '技术' });
        const step1 = parse(
          await client.callTool({ name: 'list_notes_by_tag', arguments: { tag: '技术' } }),
        );
        console.log(`  [返回] 技术标签下 ${step1.total} 篇，模型据此筛选 3 篇：`);
        logTool('search_notes', { keyword: '全栈' });
        const step2 = parse(
          await client.callTool({ name: 'search_notes', arguments: { keyword: '全栈' } }),
        );
        const picked = [...step1.notes, ...step2.notes]
          .filter((n, i, arr) => arr.findIndex((x) => x.slug === n.slug) === i)
          .slice(0, 3);
        for (const [i, note] of picked.entries()) {
          console.log(`  ${i + 1}. ${note.title}`);
          console.log(`     ${note.url}`);
          console.log(`     摘要：${note.summary}`);
        }
      },
    );

    console.log(`\n${'='.repeat(64)}`);
    console.log('演示结束：三个工具均为只读，只访问已发布文章，未接触草稿与管理接口。');
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error('演示失败：', err);
  process.exitCode = 1;
});
