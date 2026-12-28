import { useNotes, useTags } from '@/api/notes';
/**
 * 标签页：/tags 显示标签云，/tags/:name 显示该标签下的文章列表。
 * 复用后端 useTags（含已发布计数）与 useNotes（按 tag 过滤）。
 */
import { useI18n } from '@/i18n';
import { Button, Pagination, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

const { Title, Paragraph, Text } = Typography;

/** 标签云：按计数大小映射字号 */
export function Tags() {
  const { name } = useParams();
  return name ? <TagNotes key={name} name={decodeURIComponent(name)} /> : <TagCloud />;
}

function TagCloud() {
  const { t } = useI18n();
  const { data: tags, isLoading } = useTags();
  const max = Math.max(1, ...(tags ?? []).map((x) => x.count));

  return (
    <div className="mx-auto max-w-[1080px] px-6 mobile-pad py-12">
      <Title level={1} className="!mb-2 !text-3xl">
        {t('tags.title')}
      </Title>
      <Paragraph type="secondary">{t('tags.intro')}</Paragraph>
      {isLoading && <Paragraph type="secondary">{t('admin.loading')}</Paragraph>}
      {!isLoading && !tags?.length && <Paragraph type="secondary">{t('tags.empty')}</Paragraph>}
      <div className="mt-8 flex flex-wrap items-center gap-3 rounded-xl border border-[color:var(--border)] bg-[color:var(--surface)] p-8">
        {tags?.map((x) => {
          // 字号从 14px 到 28px 按计数线性映射
          const size = 14 + (x.count / max) * 14;
          return (
            <Link key={x.name} to={`/tags/${encodeURIComponent(x.name)}`} className="no-underline">
              <Tag
                className="!m-0 !cursor-pointer !rounded-full !px-3 !py-1 !leading-relaxed"
                style={{ fontSize: size }}
              >
                {x.name} <span className="opacity-60">({x.count})</span>
              </Tag>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function TagNotes({ name }: { name: string }) {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const [pageSize] = useState(12);
  const { data, isLoading } = useNotes({
    page,
    pageSize,
    tag: name,
    sortBy: 'publishedAt',
    sortOrder: 'desc',
  });

  return (
    <div className="mx-auto max-w-[1080px] px-6 py-12">
      <div className="mb-6 flex items-center justify-between gap-3">
        <div>
          <Title level={1} className="!mb-1 !text-3xl">
            # {name}
          </Title>
          <Paragraph type="secondary" className="!mb-0">
            {data?.total ?? 0} {t('tags.unit')}
          </Paragraph>
        </div>
        <Link to="/tags">
          <Button type="link">{t('tags.all')}</Button>
        </Link>
      </div>
      {isLoading && <Paragraph type="secondary">{t('admin.loading')}</Paragraph>}
      {!isLoading && data?.items.length === 0 && (
        <Paragraph type="secondary">{t('notes.empty')}</Paragraph>
      )}
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {data?.items.map((note, i) => (
          <Link
            key={note.id}
            to={`/notes/${note.slug}`}
            className="group flex flex-col rounded-xl border border-[color:var(--border)] bg-[color:var(--surface)] p-5 no-underline transition-shadow hover:shadow-md"
          >
            {note.coverImage ? (
              <img
                src={note.coverImage}
                alt={note.title}
                className="mb-3 h-24 w-full rounded-lg object-cover"
              />
            ) : (
              <div className="mb-3 flex h-24 items-center justify-center rounded-lg bg-gradient-to-br from-blue-50 to-cyan-50 text-3xl dark:from-slate-800 dark:to-slate-700">
                {['✦', '◈', '❋', '✧', '◐', '✎'][i % 6]}
              </div>
            )}
            <Title
              level={4}
              className="!mb-2 !text-base !leading-snug !text-[color:var(--text)] group-hover:!text-[color:var(--brand)]"
            >
              {note.title}
            </Title>
            <Paragraph className="!mb-3 !line-clamp-2 !flex-1 !text-sm !text-[color:var(--text-secondary)]">
              {note.summary || note.content.replace(/[#*`>\[\]]/g, '').slice(0, 100)}
            </Paragraph>
            <Text className="!text-xs !text-[color:var(--text-muted)]">
              {(note.publishedAt ?? note.createdAt).slice(0, 10)}
            </Text>
          </Link>
        ))}
      </div>
      {data && data.total > pageSize && (
        <Pagination
          className="mt-8 text-center"
          current={page}
          pageSize={pageSize}
          total={data.total}
          onChange={(p) => {
            setPage(p);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      )}
    </div>
  );
}
