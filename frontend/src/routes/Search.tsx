import { useNotes, useTags } from '@/api/notes';
import { Highlight } from '@/components/Highlight';
/**
 * 独立搜索页：/search?keyword=xxx&tag=yyy&from=2024-01-01&to=2024-12-31
 * 关键词 + 标签 + 日期范围组合过滤，全部由后端完成；结果高亮关键词。
 * 从 header 搜索图标或 URL 参数进入。
 */
import { useI18n } from '@/i18n';
import { readMinutes } from '@/lib/reading';
import { Button, DatePicker, Input, Pagination, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

const { Title, Paragraph, Text } = Typography;
const { RangePicker } = DatePicker;

export function Search() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const search = params.toString();
  const [keyword, setKeyword] = useState(params.get('keyword') ?? '');
  const [debounced, setDebounced] = useState(params.get('keyword') ?? '');
  const [tag, setTag] = useState(params.get('tag') ?? undefined);
  const [range, setRange] = useState<[string | null, string | null]>([
    params.get('from'),
    params.get('to'),
  ]);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(12);

  // 关键词防抖 300ms，同步到 URL 以便分享/回退
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(keyword.trim());
      setPage(1);
      const next = new URLSearchParams(search);
      if (keyword.trim()) next.set('keyword', keyword.trim());
      else next.delete('keyword');
      setParams(next, { replace: true });
    }, 300);
    return () => clearTimeout(timer);
  }, [keyword, search, setParams]);

  const { data, isLoading } = useNotes({
    page,
    pageSize,
    ...(debounced ? { keyword: debounced } : {}),
    ...(tag ? { tag } : {}),
    ...(range[0] ? { dateFrom: range[0] } : {}),
    ...(range[1] ? { dateTo: range[1] } : {}),
    sortBy: 'publishedAt',
    sortOrder: 'desc',
  });
  const { data: tags } = useTags();

  const onRangeChange = (_: unknown, strs: [string | null, string | null]) => {
    setRange(strs);
    setPage(1);
    const next = new URLSearchParams(params);
    if (strs[0]) next.set('from', strs[0]);
    else next.delete('from');
    if (strs[1]) next.set('to', strs[1]);
    else next.delete('to');
    setParams(next, { replace: true });
  };

  return (
    <div className="mx-auto max-w-[1080px] px-6 mobile-pad py-12">
      <Title level={1} className="!mb-2 !text-3xl">
        {t('search.title')}
      </Title>
      <Paragraph type="secondary">{t('search.intro')}</Paragraph>

      {/* 过滤区：关键词 + 标签 + 日期范围 */}
      <div className="mb-8 flex flex-wrap items-center gap-3 border-b border-[color:var(--border)] pb-5">
        <Input.Search
          allowClear
          autoFocus
          placeholder={t('desk.search')}
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          className="!w-full sm:!w-72"
        />
        <RangePicker
          onChange={onRangeChange}
          allowEmpty={[true, true]}
          className="!w-full sm:!w-64"
        />
        <div className="flex flex-wrap gap-2">
          {tag && (
            <Button
              size="small"
              type="primary"
              onClick={() => {
                setTag(undefined);
                setPage(1);
              }}
            >
              {tag} ×
            </Button>
          )}
          {tags
            ?.filter((x) => x.name !== tag)
            .slice(0, 8)
            .map((x) => (
              <Tag
                key={x.name}
                className="cursor-pointer !py-1"
                onClick={() => {
                  setTag(x.name);
                  setPage(1);
                }}
              >
                {x.name} {x.count}
              </Tag>
            ))}
        </div>
      </div>

      {/* 结果统计 */}
      {data && (
        <Paragraph type="secondary" className="!mb-4">
          {t('search.found')} {data.total}
        </Paragraph>
      )}
      {isLoading && <Paragraph type="secondary">{t('admin.loading')}</Paragraph>}
      {!isLoading && data?.items.length === 0 && (
        <Paragraph type="secondary">{t('search.noResult')}</Paragraph>
      )}

      {/* 结果列表 */}
      <div className="space-y-4">
        {data?.items.map((note) => (
          <Link
            key={note.id}
            to={`/notes/${note.slug}`}
            className="block rounded-xl border border-[color:var(--border)] bg-[color:var(--surface)] p-5 no-underline transition-shadow hover:shadow-md"
          >
            <Title
              level={4}
              className="!mb-1 !text-base !leading-snug !text-[color:var(--text)] group-hover:!text-[color:var(--brand)]"
            >
              <Highlight text={note.title} keyword={debounced} />
            </Title>
            <Paragraph className="!mb-2 !line-clamp-2 !text-sm !text-[color:var(--text-secondary)]">
              <Highlight
                text={note.summary || note.content.replace(/[#*`>\[\]]/g, '').slice(0, 150)}
                keyword={debounced}
              />
            </Paragraph>
            <div className="flex flex-wrap items-center gap-2">
              {note.tags.slice(0, 3).map((x) => (
                <Tag key={x} className="!text-xs">
                  {x}
                </Tag>
              ))}
              <Text className="!text-xs !text-[color:var(--text-muted)]">
                {(note.publishedAt ?? note.createdAt).slice(0, 10)} · {readMinutes(note.content)}{' '}
                {t('notes.minRead')}
              </Text>
            </div>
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
