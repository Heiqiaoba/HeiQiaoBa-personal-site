/**
 * Markdown 导入/导出的纯函数测试：
 * - noteToMarkdown 生成可被 parseMarkdownDocument 正确读回的 frontmatter；
 * - tags 数组、summary、series、status 等字段在往返中不丢失；
 * - 容错边界：无 frontmatter、BOM、CRLF、非法 tags 行都不应抛错。
 */
import { describe, expect, it } from 'vitest';
import type { Note } from '../contract.js';
import { noteToMarkdown, parseMarkdownDocument } from './note.service.js';

const sample: Note = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'hello-world',
  title: 'Hello World',
  summary: '一篇测试笔记',
  coverImage: '',
  series: '测试系列',
  isPinned: false,
  content: '正文内容，带 **加粗**。',
  status: 'published',
  viewCount: 0,
  likeCount: 0,
  tags: ['测试', 'markdown'],
  publishedAt: '2026-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('note markdown round-trip', () => {
  it('noteToMarkdown output parses back with all frontmatter fields', () => {
    const md = noteToMarkdown(sample);
    expect(md.startsWith('---\n')).toBe(true);
    const { meta, content } = parseMarkdownDocument(md);
    expect(meta.title).toBe(sample.title);
    expect(meta.slug).toBe(sample.slug);
    expect(meta.summary).toBe(sample.summary);
    expect(meta.series).toBe(sample.series);
    expect(meta.status).toBe(sample.status);
    expect(meta.tags).toEqual(sample.tags);
    expect(content).toBe(sample.content);
  });

  it('handles BOM and CRLF frontmatter', () => {
    const md =
      '\uFEFF---\r\ntitle: CRLF 标题\r\nstatus: draft\r\ntags: [a, "b c"]\r\n---\r\n\r\n正文\r\n';
    const { meta, content } = parseMarkdownDocument(md);
    expect(meta.title).toBe('CRLF 标题');
    expect(meta.status).toBe('draft');
    expect(meta.tags).toEqual(['a', 'b c']);
    expect(content).toBe('正文');
  });

  it('returns entire text as content when there is no frontmatter', () => {
    const { meta, content } = parseMarkdownDocument('  纯正文，没有元信息  ');
    expect(meta).toEqual({});
    expect(content).toBe('纯正文，没有元信息');
  });

  it('ignores malformed frontmatter lines instead of throwing', () => {
    const md = '---\n: no key\ntags: not-an-array\nstatus: weird\nvalid: x\n---\n正文';
    const { meta } = parseMarkdownDocument(md);
    expect(meta.status).toBeUndefined();
    expect(meta.tags).toBeUndefined();
  });
});
