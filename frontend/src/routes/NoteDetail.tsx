import { useLikeStatus, useNote, useNotes, useToggleLike } from '@/api/notes';
import { Comments } from '@/components/Comments';
import { MarkdownView } from '@/components/MarkdownView';
import { ReadingProgress } from '@/components/ReadingProgress';
/**
 * 公开笔记详情页（vanBlog 风格）：阅读进度条、Markdown 正文、目录 TOC、
 * 代码复制、上一篇/下一篇。仅已发布笔记对访客可见。
 */
import { useI18n } from '@/i18n';
import { favorites } from '@/lib/favorites';
import { Can } from '@/lib/permissions';
import { readMinutes, wordCount } from '@/lib/reading';
import { track } from '@/lib/telemetry';
import { useDocumentMeta } from '@/lib/useDocumentMeta';
import { Button, Spin, Tag, Typography } from 'antd';
import GithubSlugger from 'github-slugger';
import { useSyncExternalStore } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

const { Title, Paragraph } = Typography;

type TocItem = { level: number; text: string; id: string };

/**
 * 从 Markdown 提取标题生成 TOC。
 * 用 github-slugger 生成 id，与 MarkdownView 里的 rehype-slug 完全一致，
 * 保证目录锚点能正确跳到对应标题。
 */
function buildToc(markdown: string): TocItem[] {
  const items: TocItem[] = [];
  const slugger = new GithubSlugger();
  for (const line of markdown.split('\n')) {
    const m = line.match(/^(#{1,3})\s+(.+)$/);
    if (!m) continue;
    const [, hashes, raw] = m;
    if (!hashes || !raw) continue;
    const level = hashes.length;
    const text = raw.replace(/[*`_]/g, '').trim();
    items.push({ level, text, id: slugger.slug(text) });
  }
  return items;
}

export function NoteDetail() {
  const { slug = '' } = useParams();
  const { t } = useI18n();
  const { data: note, isLoading, isError } = useNote(slug);
  const { data: allNotes } = useNotes({ page: 1, pageSize: 100 });
  const favData = useSyncExternalStore(
    favorites.subscribe,
    favorites.getSnapshot,
    favorites.getSnapshot,
  );
  const favSlugs = favorites.allSlugs(favData);
  const { data: likeStatus } = useLikeStatus(note?.id);
  const toggleLike = useToggleLike(note?.id ?? '');
  const [liked, setLiked] = useState(false);

  useEffect(() => {
    setLiked(likeStatus?.liked ?? false);
  }, [likeStatus?.liked]);

  // 详情页埋点：记录 note_view（用户无感，userId 由后端从会话补全）
  const noteId = note?.id;
  const noteSlug = note?.slug;
  useEffect(() => {
    if (noteId && noteSlug) track('note_view', { slug: noteSlug, noteId });
  }, [noteId, noteSlug]);

  const onLike = async () => {
    if (!note || toggleLike.isPending) return;
    const next = !liked;
    setLiked(next); // 乐观更新
    try {
      const res = await toggleLike.mutateAsync();
      setLiked(res.liked);
    } catch {
      setLiked(!next); // 失败回滚
    }
  };

  // TOC 从 Markdown 标题生成；rehype-slug 会自动给渲染后的标题加同样的 id
  const toc = useMemo(() => (note ? buildToc(note.content) : []), [note]);

  const { prev, next, seriesItems } = useMemo(() => {
    const items = allNotes?.items ?? [];
    // 有系列：按系列内顺序导航；无系列：按全站时间顺序导航
    if (note?.series) {
      const series = items.filter((n) => n.series === note.series);
      const idx = series.findIndex((n) => n.id === note.id);
      return {
        prev: idx > 0 ? series[idx - 1] : undefined,
        next: idx >= 0 && idx < series.length - 1 ? series[idx + 1] : undefined,
        seriesItems: series,
      };
    }
    const idx = items.findIndex((n) => n.id === note?.id);
    return {
      prev: idx > 0 ? items[idx - 1] : undefined,
      next: idx >= 0 && idx < items.length - 1 ? items[idx + 1] : undefined,
      seriesItems: [] as typeof items,
    };
  }, [allNotes, note]);

  useDocumentMeta({
    title: note ? `${note.title} · 黑巧巴笔记` : '黑巧巴笔记',
    description: note?.summary || undefined,
    image: note?.coverImage || undefined,
    jsonLd: note
      ? {
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: note.title,
          description: note.summary,
          image: note.coverImage || undefined,
          datePublished: note.publishedAt ?? note.createdAt,
          dateModified: note.updatedAt,
          author: { '@type': 'Person', name: '黑巧巴' },
        }
      : undefined,
  });

  if (isLoading)
    return (
      <div className="p-16 text-center">
        <Spin />
      </div>
    );
  if (isError || !note)
    return (
      <div className="mx-auto max-w-[720px] px-6 mobile-pad py-14">
        <Paragraph type="danger">{t('notes.notFound')}</Paragraph>
        <Link to="/notes">
          <Button type="link" className="!px-0">
            {t('notes.back')}
          </Button>
        </Link>
      </div>
    );

  return (
    <>
      <ReadingProgress />
      <div className="mx-auto flex max-w-[1080px] gap-10 px-6 py-12">
        <article className="min-w-0 flex-1">
          <div className="mb-4 flex items-center justify-between gap-3">
            <Link to="/notes">
              <Button type="link" className="!px-0">
                {t('notes.back')}
              </Button>
            </Link>
            <Can perm="note:update">
              <Link to={`/write/${note.id}`}>
                <Button type="link" size="small" className="!px-0">
                  {t('notes.edit')}
                </Button>
              </Link>
            </Can>
          </div>
          <Title level={1} className="!mb-3 !text-[1.7rem] !leading-tight sm:!text-[2.2rem]">
            {note.title}
          </Title>
          {note.coverImage && (
            <img
              src={note.coverImage}
              alt={note.title}
              className="mb-6 max-h-80 w-full rounded-xl object-cover"
            />
          )}
          {note.series && (
            <div className="mb-4 rounded-lg border-l-[3px] border-[color:var(--brand)] bg-[color:var(--brand-soft)] px-4 py-2 text-sm">
              {t('notes.series')}: <strong>{note.series}</strong>
              {seriesItems.length > 1 && (
                <span className="ml-2 opacity-70">
                  ({seriesItems.length} {t('notes.seriesParts')})
                </span>
              )}
            </div>
          )}
          <div className="mb-6 flex flex-wrap items-center gap-2">
            {note.tags.map((tag) => (
              <Tag key={tag}>{tag}</Tag>
            ))}
            {note.publishedAt && (
              <span className="text-sm text-[color:var(--text-secondary)]">
                {t('notes.date')}: {new Date(note.publishedAt).toLocaleDateString()}
              </span>
            )}
            <span className="text-sm text-[color:var(--text-secondary)]">
              {wordCount(note.content)} {t('notes.words')} · {readMinutes(note.content)}{' '}
              {t('notes.minRead')}
            </span>
            <span className="text-sm text-[color:var(--text-secondary)]">
              {note.viewCount} {t('notes.views')}
            </span>
            <Button
              size="small"
              type={liked ? 'primary' : 'default'}
              onClick={onLike}
              disabled={toggleLike.isPending}
              className="!ml-1"
            >
              {liked ? '♥ ' : '♡ '}
              {note.likeCount} {t('notes.likes')}
            </Button>
            <Button
              size="small"
              type={favSlugs.includes(note.slug) ? 'primary' : 'default'}
              onClick={() => favorites.toggle(note.slug)}
            >
              {favSlugs.includes(note.slug) ? '★ ' : '☆ '}
              {t(favSlugs.includes(note.slug) ? 'notes.favorited' : 'notes.favorite')}
            </Button>
          </div>
          {note.summary && (
            <Paragraph
              type="secondary"
              className="!border-l-[3px] !border-[color:var(--brand)] !pl-4 !text-base"
            >
              {note.summary}
            </Paragraph>
          )}
          <MarkdownView content={note.content} />
          {/* 相关推荐：按标签相似度，由后端 /notes/:slug 直接返回 */}
          {note.related?.length > 0 && (
            <div className="mt-10 border-t border-[color:var(--border)] pt-6">
              <div className="mb-4 text-xs font-semibold uppercase tracking-wide text-[color:var(--text-secondary)]">
                {t('notes.related')}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {note.related.map((r) => (
                  <Link
                    key={r.id}
                    to={`/notes/${r.slug}`}
                    className="flex flex-col rounded-lg border border-[color:var(--border)] p-3 no-underline hover:bg-black/[0.02]"
                  >
                    <span className="truncate text-sm text-[color:var(--text)]">{r.title}</span>
                    <span className="mt-1 flex flex-wrap gap-1">
                      {r.tags.slice(0, 3).map((tag) => (
                        <Tag key={tag} className="!text-xs">
                          {tag}
                        </Tag>
                      ))}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}

          <Comments slug={note.slug} />

          {/* 上一篇/下一篇 */}
          <div className="mt-12 grid gap-4 border-t border-[color:var(--border)] pt-6 sm:grid-cols-2">
            {prev ? (
              <Link
                to={`/notes/${prev.slug}`}
                className="rounded-lg border border-[color:var(--border)] p-4 no-underline hover:bg-black/[0.02]"
              >
                <div className="text-xs text-[color:var(--text-secondary)]">
                  ← {t('notes.prev')}
                </div>
                <div className="mt-1 truncate text-sm text-[color:var(--text)]">{prev.title}</div>
              </Link>
            ) : (
              <div />
            )}
            {next && (
              <Link
                to={`/notes/${next.slug}`}
                className="rounded-lg border border-[color:var(--border)] p-4 text-right no-underline hover:bg-black/[0.02]"
              >
                <div className="text-xs text-[color:var(--text-secondary)]">
                  {t('notes.next')} →
                </div>
                <div className="mt-1 truncate text-sm text-[color:var(--text)]">{next.title}</div>
              </Link>
            )}
          </div>
        </article>

        {/* 目录 TOC */}
        {toc.length > 1 && (
          <aside className="hidden w-52 shrink-0 lg:block">
            <div className="sticky top-8">
              <div className="mb-3 text-xs font-semibold uppercase tracking-wide text-[color:var(--text-secondary)]">
                {t('notes.toc')}
              </div>
              <nav className="flex flex-col gap-1 border-l border-[color:var(--border)] pl-3">
                {toc.map((item) => (
                  <a
                    key={item.id}
                    href={`#${item.id}`}
                    className={`text-sm no-underline hover:text-[color:var(--brand)] ${item.level === 3 ? 'pl-3' : ''} text-[color:var(--text-secondary)]`}
                  >
                    {item.text}
                  </a>
                ))}
              </nav>
            </div>
          </aside>
        )}
      </div>
    </>
  );
}
