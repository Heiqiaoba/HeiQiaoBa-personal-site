/**
 * 笔记业务层：Notes 的查询与写操作，含标签同步与发布状态约束。
 *
 * 公开查询只返回 status=published；管理端查询返回全部。
 * 标签以名称存储，写入时按名称复用/创建 tag，并重建 note_tags 关联。
 */
import { type SQL, and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import type { CreateNoteInput, Note, NoteListQuery, UpdateNoteInput } from '../contract.js';
import { db, schema } from '../db/index.js';
import { Errors } from '../lib/errors.js';

type NoteRow = typeof schema.notes.$inferSelect;

/** DB 行 → API DTO（含标签与点赞数） */
function toDTO(row: NoteRow, tagNames: string[], likeCount = 0): Note {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    coverImage: row.coverImage,
    series: row.series,
    isPinned: row.isPinned === 1,
    content: row.content,
    status: row.status as Note['status'],
    viewCount: row.viewCount,
    likeCount,
    tags: tagNames,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** 批量统计笔记点赞数 */
async function likeCountsForNotes(noteIds: string[]): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (!noteIds.length) return result;
  const rows = await db
    .select({ noteId: schema.likes.noteId, count: sql<number>`count(*)::int` })
    .from(schema.likes)
    .where(inArray(schema.likes.noteId, noteIds))
    .groupBy(schema.likes.noteId);
  for (const row of rows) result.set(row.noteId, row.count);
  return result;
}

/** 批量取笔记对应的标签名 */
async function tagsForNotes(noteIds: string[]): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (!noteIds.length) return result;
  const rows = await db
    .select({ noteId: schema.noteTags.noteId, name: schema.tags.name })
    .from(schema.noteTags)
    .innerJoin(schema.tags, eq(schema.noteTags.tagId, schema.tags.id))
    .where(inArray(schema.noteTags.noteId, noteIds));
  for (const row of rows) {
    const list = result.get(row.noteId) ?? [];
    list.push(row.name);
    result.set(row.noteId, list);
  }
  return result;
}

/**
 * 列表查询（全部在 SQL 层完成过滤/搜索/排序/分页）：
 * - publicOnly=true：强制只看 published，忽略传入的 status
 * - 管理端：可按 status 精确过滤（文章管理=全部、草稿箱=draft）
 * - keyword：ILIKE 模糊匹配标题/摘要/正文
 * - sortBy + sortOrder：动态排序，title 用 collate 忽略大小写
 */
export async function listNotes(query: NoteListQuery, publicOnly: boolean) {
  const conditions: SQL[] = [publicOnly ? eq(schema.notes.status, 'published') : sql`true`];

  // 状态过滤（仅管理端生效）
  if (!publicOnly && query.status) {
    conditions.push(eq(schema.notes.status, query.status));
  }

  // 标签过滤（精确匹配标签名）
  if (query.tag) {
    const tagged = db
      .select({ noteId: schema.noteTags.noteId })
      .from(schema.noteTags)
      .innerJoin(schema.tags, eq(schema.noteTags.tagId, schema.tags.id))
      .where(eq(schema.tags.name, query.tag));
    conditions.push(inArray(schema.notes.id, tagged));
  }

  // 关键词搜索：标题 / 摘要 / 正文
  if (query.keyword?.trim()) {
    const kw = `%${query.keyword.trim()}%`;
    const kwCondition = or(
      ilike(schema.notes.title, kw),
      ilike(schema.notes.summary, kw),
      ilike(schema.notes.content, kw),
    );
    if (kwCondition) conditions.push(kwCondition);
  }

  // 发布时间范围过滤（搜索页用；日期字符串直接按文本比较即可命中当天）
  const dateCol = sql`coalesce(${schema.notes.publishedAt}, ${schema.notes.createdAt})`;
  if (query.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(query.dateFrom)) {
    conditions.push(sql`${dateCol} >= ${query.dateFrom}::timestamptz`);
  }
  if (query.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(query.dateTo)) {
    // dateTo 取当天结束：加一天后用 <
    conditions.push(sql`${dateCol} < (${query.dateTo}::date + interval '1 day')`);
  }

  const where = and(...conditions);

  // 排序字段白名单（契约已校验，这里再做一次映射 defense-in-depth）
  const sortColumn =
    query.sortBy === 'title'
      ? sql`lower(${schema.notes.title})`
      : query.sortBy === 'updatedAt'
        ? schema.notes.updatedAt
        : query.sortBy === 'createdAt'
          ? schema.notes.createdAt
          : schema.notes.publishedAt;
  const orderFn = query.sortOrder === 'asc' ? asc : desc;
  // 次要排序：按 id 保证分页稳定性，避免同值字段导致记录漂移
  // 置顶优先（仅公开列表；管理端保持原有排序以便管理）
  const orderBy = publicOnly
    ? [desc(schema.notes.isPinned), orderFn(sortColumn), desc(schema.notes.id)]
    : [orderFn(sortColumn), desc(schema.notes.id)];

  const countRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.notes)
    .where(where);
  const count = countRows[0]?.count ?? 0;
  const rows = await db
    .select()
    .from(schema.notes)
    .where(where)
    .orderBy(...orderBy)
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);
  const tagMap = await tagsForNotes(rows.map((r) => r.id));
  const likeMap = await likeCountsForNotes(rows.map((r) => r.id));
  return {
    items: rows.map((r) => toDTO(r, tagMap.get(r.id) ?? [], likeMap.get(r.id) ?? 0)),
    total: count,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** 按 slug 查询；publicOnly=true 时草稿不可见（返回 404） */
export async function getNoteBySlug(slug: string, publicOnly: boolean): Promise<Note> {
  const [row] = await db.select().from(schema.notes).where(eq(schema.notes.slug, slug)).limit(1);
  if (!row || (publicOnly && row.status !== 'published')) throw Errors.notFound('Note not found');
  const tagMap = await tagsForNotes([row.id]);
  const likeMap = await likeCountsForNotes([row.id]);
  return toDTO(row, tagMap.get(row.id) ?? [], likeMap.get(row.id) ?? 0);
}

/**
 * 阅读量 +1（按访客去重）：同一 visitorId 24 小时内只读计数一次。
 * 用唯一索引 + onConflictDoNothing 保证并发下也只计一次。
 */
export async function incrementViewCount(id: string, visitorId: string): Promise<void> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const record = await db
    .insert(schema.noteViews)
    .values({ id: crypto.randomUUID(), noteId: id, visitorId })
    .onConflictDoNothing({ target: [schema.noteViews.noteId, schema.noteViews.visitorId] })
    .returning({ id: schema.noteViews.id });

  // 已有记录：超过 24 小时则更新时间并重新计数；24 小时内则跳过
  if (record.length === 0) {
    const updated = await db
      .update(schema.noteViews)
      .set({ createdAt: new Date() })
      .where(
        and(
          eq(schema.noteViews.noteId, id),
          eq(schema.noteViews.visitorId, visitorId),
          sql`${schema.noteViews.createdAt} < ${cutoff}`,
        ),
      )
      .returning({ id: schema.noteViews.id });
    if (updated.length === 0) return;
  }

  await db
    .update(schema.notes)
    .set({ viewCount: sql`${schema.notes.viewCount} + 1` })
    .where(eq(schema.notes.id, id));
}

/** 重建某笔记的标签关联 */
async function syncTags(noteId: string, tagNames: string[]) {
  await db.delete(schema.noteTags).where(eq(schema.noteTags.noteId, noteId));
  for (const name of tagNames) {
    let [tag] = await db.select().from(schema.tags).where(eq(schema.tags.name, name)).limit(1);
    if (!tag) {
      const id = crypto.randomUUID();
      await db.insert(schema.tags).values({ id, name });
      tag = { id, name };
    }
    await db.insert(schema.noteTags).values({ noteId, tagId: tag.id });
  }
}

/** 新建笔记 */
export async function createNote(input: CreateNoteInput): Promise<Note> {
  const id = crypto.randomUUID();
  const now = new Date();
  const publishedAt = input.status === 'published' ? now : null;
  await db.insert(schema.notes).values({
    id,
    slug: input.slug,
    title: input.title,
    summary: input.summary,
    coverImage: input.coverImage,
    series: input.series,
    isPinned: input.isPinned ? 1 : 0,
    content: input.content,
    status: input.status,
    publishedAt,
    createdAt: now,
    updatedAt: now,
  });
  await syncTags(id, input.tags);
  return getNoteBySlug(input.slug, false);
}

/** 保存一个历史版本（只保留最近 20 版） */
async function snapshotVersion(row: NoteRow): Promise<void> {
  await db.insert(schema.noteVersions).values({
    id: crypto.randomUUID(),
    noteId: row.id,
    title: row.title,
    summary: row.summary,
    coverImage: row.coverImage,
    content: row.content,
  });
  // 清理旧版本：按创建时间倒序保留最近 20 版
  const versions = await db
    .select({ id: schema.noteVersions.id })
    .from(schema.noteVersions)
    .where(eq(schema.noteVersions.noteId, row.id))
    .orderBy(desc(schema.noteVersions.createdAt));
  const stale = versions.slice(20).map((v) => v.id);
  if (stale.length) {
    await db.delete(schema.noteVersions).where(inArray(schema.noteVersions.id, stale));
  }
}

/** 更新笔记 */
export async function updateNote(id: string, input: UpdateNoteInput): Promise<Note> {
  const [existing] = await db.select().from(schema.notes).where(eq(schema.notes.id, id)).limit(1);
  if (!existing) throw Errors.notFound('Note not found');
  // 内容/元数据发生变化时先留一版历史（纯状态切换也算一次保存）
  await snapshotVersion(existing);
  const patch: Partial<typeof schema.notes.$inferInsert> = { updatedAt: new Date() };
  if (input.slug !== undefined) patch.slug = input.slug;
  if (input.title !== undefined) patch.title = input.title;
  if (input.summary !== undefined) patch.summary = input.summary;
  if (input.coverImage !== undefined) patch.coverImage = input.coverImage;
  if (input.series !== undefined) patch.series = input.series;
  if (input.isPinned !== undefined) patch.isPinned = input.isPinned ? 1 : 0;
  if (input.content !== undefined) patch.content = input.content;
  if (input.status !== undefined) {
    patch.status = input.status;
    if (input.status === 'published' && !existing.publishedAt) patch.publishedAt = new Date();
  }
  await db.update(schema.notes).set(patch).where(eq(schema.notes.id, id));
  if (input.tags !== undefined) await syncTags(id, input.tags);
  const [updated] = await db.select().from(schema.notes).where(eq(schema.notes.id, id)).limit(1);
  if (!updated) throw Errors.notFound('Note not found');
  const tagMap = await tagsForNotes([id]);
  const likeMap = await likeCountsForNotes([id]);
  return toDTO(updated, tagMap.get(id) ?? [], likeMap.get(id) ?? 0);
}

/** 删除笔记（关联标签会自动级联删除） */
export async function deleteNote(id: string): Promise<void> {
  const [row] = await db.select().from(schema.notes).where(eq(schema.notes.id, id)).limit(1);
  if (!row) throw Errors.notFound('Note not found');
  await db.delete(schema.notes).where(eq(schema.notes.id, id));
}

/** 按 id 取笔记（管理端用） */
export async function getNoteById(id: string): Promise<Note> {
  const [row] = await db.select().from(schema.notes).where(eq(schema.notes.id, id)).limit(1);
  if (!row) throw Errors.notFound('Note not found');
  const tagMap = await tagsForNotes([id]);
  const likeMap = await likeCountsForNotes([id]);
  return toDTO(row, tagMap.get(id) ?? [], likeMap.get(id) ?? 0);
}

/**
 * 切换点赞：同一 noteId + userId 已有点赞则取消，否则新增。
 * 返回 { liked, likeCount }。userId 由客户端生成并持久化（登录前后稳定）。
 */
export async function toggleLike(
  noteId: string,
  userId: string,
): Promise<{ liked: boolean; likeCount: number }> {
  const [note] = await db.select().from(schema.notes).where(eq(schema.notes.id, noteId)).limit(1);
  if (!note || note.status !== 'published') throw Errors.notFound('Note not found');

  const existing = await db
    .select({ id: schema.likes.id })
    .from(schema.likes)
    .where(and(eq(schema.likes.noteId, noteId), eq(schema.likes.userId, userId)))
    .limit(1);

  const [like] = existing;
  if (like) {
    await db.delete(schema.likes).where(eq(schema.likes.id, like.id));
  } else {
    await db.insert(schema.likes).values({ id: crypto.randomUUID(), noteId, userId });
  }

  const countRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.likes)
    .where(eq(schema.likes.noteId, noteId));
  return { liked: !existing.length, likeCount: countRows[0]?.count ?? 0 };
}

/** 查询某访客是否已点赞（供详情页展示按钮状态） */
export async function hasLiked(noteId: string, userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: schema.likes.id })
    .from(schema.likes)
    .where(and(eq(schema.likes.noteId, noteId), eq(schema.likes.userId, userId)))
    .limit(1);
  return rows.length > 0;
}

/** 标签列表（含笔记计数，仅已发布） */
export async function listTags() {
  return db
    .select({ name: schema.tags.name, count: sql<number>`count(*)::int` })
    .from(schema.tags)
    .innerJoin(schema.noteTags, eq(schema.noteTags.tagId, schema.tags.id))
    .innerJoin(schema.notes, eq(schema.notes.id, schema.noteTags.noteId))
    .where(eq(schema.notes.status, 'published'))
    .groupBy(schema.tags.name)
    .orderBy(desc(sql`count(*)`));
}

/**
 * 相关推荐：取与目标笔记标签重合度最高的已发布笔记（不含自身）。
 * 排序：共同标签数 desc → viewCount desc；limit 默认 5。
 */
export async function relatedNotes(noteId: string, limit = 5): Promise<Note[]> {
  // 目标笔记的标签名集合
  const ownTags = await db
    .select({ name: schema.tags.name })
    .from(schema.noteTags)
    .innerJoin(schema.tags, eq(schema.noteTags.tagId, schema.tags.id))
    .where(eq(schema.noteTags.noteId, noteId));
  if (!ownTags.length) return [];

  // 与目标笔记共享至少一个标签的已发布笔记 + 共同标签数
  const rows = await db
    .select({
      noteId: schema.notes.id,
      shared: sql<number>`count(*)::int`,
    })
    .from(schema.noteTags)
    .innerJoin(schema.tags, eq(schema.noteTags.tagId, schema.tags.id))
    .innerJoin(schema.notes, eq(schema.notes.id, schema.noteTags.noteId))
    .where(
      and(
        eq(schema.notes.status, 'published'),
        sql`${schema.notes.id} <> ${noteId}`,
        inArray(
          schema.tags.name,
          ownTags.map((t) => t.name),
        ),
      ),
    )
    .groupBy(schema.notes.id)
    .orderBy(desc(sql`count(*)`), desc(schema.notes.viewCount))
    .limit(limit);

  const ids = rows.map((r) => r.noteId);
  if (!ids.length) return [];
  const notes = await db.select().from(schema.notes).where(inArray(schema.notes.id, ids));
  const tagMap = await tagsForNotes(ids);
  const likeMap = await likeCountsForNotes(ids);
  // 按共同标签数排序输出（SQL 已排过，这里保持顺序映射）
  const byId = new Map(notes.map((n) => [n.id, n]));
  return ids
    .map((id) => byId.get(id))
    .filter((n): n is NonNullable<typeof n> => !!n)
    .map((n) => toDTO(n, tagMap.get(n.id) ?? [], likeMap.get(n.id) ?? 0));
}

// ============================================================
// 版本历史
// ============================================================

export type NoteVersion = {
  id: string;
  noteId: string;
  title: string;
  summary: string;
  coverImage: string;
  content: string;
  createdAt: string;
};

/** 列出某笔记的历史版本（最近 20 版，倒序） */
export async function listVersions(noteId: string): Promise<NoteVersion[]> {
  const rows = await db
    .select()
    .from(schema.noteVersions)
    .where(eq(schema.noteVersions.noteId, noteId))
    .orderBy(desc(schema.noteVersions.createdAt))
    .limit(20);
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

/**
 * 恢复某个历史版本：先把当前内容存为一版（可再恢复回来），
 * 再用历史版本的内容覆盖当前笔记。
 */
export async function restoreVersion(noteId: string, versionId: string): Promise<Note> {
  const [row] = await db.select().from(schema.notes).where(eq(schema.notes.id, noteId)).limit(1);
  if (!row) throw Errors.notFound('Note not found');
  const [version] = await db
    .select()
    .from(schema.noteVersions)
    .where(and(eq(schema.noteVersions.id, versionId), eq(schema.noteVersions.noteId, noteId)))
    .limit(1);
  if (!version) throw Errors.notFound('Version not found');
  await snapshotVersion(row);
  await db
    .update(schema.notes)
    .set({
      title: version.title,
      summary: version.summary,
      coverImage: version.coverImage,
      content: version.content,
      updatedAt: new Date(),
    })
    .where(eq(schema.notes.id, noteId));
  return getNoteById(noteId);
}

// ============================================================
// 导入 / 导出（Markdown + frontmatter）
// ============================================================

/** 把一篇笔记序列化为带 frontmatter 的 Markdown */
export function noteToMarkdown(note: Note): string {
  const fm = [
    '---',
    `title: ${note.title}`,
    `slug: ${note.slug}`,
    `summary: ${note.summary}`,
    `series: ${note.series}`,
    `status: ${note.status}`,
    `tags: [${note.tags.map((t) => JSON.stringify(t)).join(', ')}]`,
    `coverImage: ${note.coverImage}`,
    '---',
  ].join('\n');
  return `${fm}\n\n${note.content}\n`;
}

/** 导出全部笔记（含草稿）为一个 Markdown 文件文本 */
export async function exportAllMarkdown(): Promise<string> {
  const all = await db.select().from(schema.notes).orderBy(desc(schema.notes.createdAt));
  const tagMap = await tagsForNotes(all.map((r) => r.id));
  return all.map((row) => noteToMarkdown(toDTO(row, tagMap.get(row.id) ?? []))).join('\n\n');
}

/**
 * 极简 frontmatter 解析：只支持 key: value 与 tags: [a, b]，不引入 YAML 依赖。
 * 返回解析后的字段与正文；无 frontmatter 时 title/slug 由调用方生成。
 */
export function parseMarkdownDocument(md: string): {
  meta: Partial<CreateNoteInput>;
  content: string;
} {
  const text = md.replace(/^\uFEFF/, '').trim();
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { meta: {}, content: text };
  const meta: Record<string, string | string[]> = {};
  for (const line of (match[1] ?? '').split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const raw = line.slice(idx + 1).trim();
    if (key === 'tags' && raw.startsWith('[') && raw.endsWith(']')) {
      meta[key] = raw
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
    } else {
      meta[key] = raw.replace(/^["']|["']$/g, '');
    }
  }
  return {
    meta: {
      ...(meta.title ? { title: String(meta.title) } : {}),
      ...(meta.slug ? { slug: String(meta.slug) } : {}),
      ...(meta.summary ? { summary: String(meta.summary) } : {}),
      ...(meta.series ? { series: String(meta.series) } : {}),
      ...(meta.coverImage ? { coverImage: String(meta.coverImage) } : {}),
      ...(meta.status === 'published' || meta.status === 'draft' ? { status: meta.status } : {}),
      ...(Array.isArray(meta.tags) ? { tags: meta.tags } : {}),
    } as Partial<CreateNoteInput>,
    content: (match[2] ?? '').trim(),
  };
}

/** 从 Markdown 文档批量导入笔记；每篇需有 frontmatter（至少 title），slug 冲突时自动加后缀 */
export async function importMarkdown(
  markdown: string,
): Promise<{ imported: number; skipped: number }> {
  // 按 frontmatter 分隔符切分文档：以 "---\ntitle:" 开头的新段落为一篇
  const parts = markdown.split(/\n(?=---\s*\r?\ntitle:)/).filter((p) => p.trim());
  let imported = 0;
  let skipped = 0;
  for (const part of parts) {
    const { meta, content } = parseMarkdownDocument(part);
    if (!meta.title || !content) {
      skipped++;
      continue;
    }
    let slug =
      meta.slug ||
      meta.title
        .toLowerCase()
        .replace(/[^\w\s-]/g, '')
        .trim()
        .replace(/\s+/g, '-') ||
      'note';
    // slug 唯一性：冲突则加短随机后缀
    const exists = await db
      .select({ id: schema.notes.id })
      .from(schema.notes)
      .where(eq(schema.notes.slug, slug))
      .limit(1);
    if (exists.length) slug = `${slug}-${crypto.randomUUID().slice(0, 6)}`;
    await createNote({
      slug,
      title: meta.title,
      summary: meta.summary ?? '',
      coverImage: meta.coverImage ?? '',
      series: meta.series ?? '',
      isPinned: false,
      status: meta.status ?? 'draft',
      tags: meta.tags ?? [],
      content,
    });
    imported++;
  }
  return { imported, skipped };
}
