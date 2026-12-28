import { useTelemetryDashboard } from '@/api/telemetry';
/**
 * 埋点看板（仅管理员）—— 重设计版：
 *
 * 布局（从上到下）：
 * 1. 顶栏：标题 + 时间范围切换（含环比说明）
 * 2. 四张概览卡：事件总数 / 独立访客 / 页面浏览 / 文章阅读，带环比涨跌标色
 * 3. 每日趋势大图（面积渐变柱状），叠加两行汇总（峰值/日均）
 * 4. 双列：事件类型分布（环形占比条）| 热门文章 Top 10（带链接）
 * 5. 双列：热门页面 Top 10 | 错误事件统计（api_error / js_error 汇总）
 * 6. 最近事件明细表格
 *
 * 图表全部纯 CSS/SVG 实现，不引入图表库；深浅主题跟随 CSS 变量。
 */
import { useI18n } from '@/i18n';
import { Select, Spin, Table, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

const { Title, Paragraph, Text } = Typography;

const EVENT_COLORS: Record<string, string> = {
  page_view: '#1772b4',
  note_view: '#13a8a8',
  api_error: '#e8684a',
  js_error: '#d4380d',
  unhandled_rejection: '#cf1322',
};

/** 环比变化：返回 { text, up }，无基数时返回 null */
function delta(cur: number, prev: number): { text: string; up: boolean } | null {
  if (prev === 0) return cur > 0 ? { text: '+100%', up: true } : null;
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return { text: '0%', up: false };
  return { text: `${pct > 0 ? '+' : ''}${pct}%`, up: pct > 0 };
}

/** 卡片容器：统一的圆角边框 + 内边距 */
function Panel({
  title,
  children,
  extra,
}: { title: string; children: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-[color:var(--border)] bg-[color:var(--surface)] p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <Title level={5} className="!mb-0 !text-gray-700 dark:!text-gray-200">
          {title}
        </Title>
        {extra}
      </div>
      {children}
    </section>
  );
}

export function Analytics() {
  const { t } = useI18n();
  const [days, setDays] = useState(7);
  const { data, isLoading, isError } = useTelemetryDashboard(days);

  const summary = data?.summary;
  const pageViews = data?.byType.find((x) => x.type === 'page_view')?.count ?? 0;
  const noteViews = data?.byType.find((x) => x.type === 'note_view')?.count ?? 0;
  const errorCount = (data?.byType ?? [])
    .filter((x) => x.type.includes('error') || x.type === 'unhandled_rejection')
    .reduce((sum, x) => sum + Number(x.count), 0);

  const totalDelta = delta(summary?.total ?? 0, summary?.prevTotal ?? 0);
  const visitorDelta = delta(summary?.visitors ?? 0, summary?.prevVisitors ?? 0);

  const cards = [
    {
      label: t('analytics.total'),
      value: summary?.total ?? 0,
      d: totalDelta,
      icon: '📊',
      color: '#1772b4',
    },
    {
      label: t('analytics.visitors'),
      value: summary?.visitors ?? 0,
      d: visitorDelta,
      icon: '👥',
      color: '#13a8a8',
    },
    { label: 'Page views', value: pageViews, d: null, icon: '👁', color: '#7c5cbf' },
    { label: 'Note views', value: noteViews, d: null, icon: '📝', color: '#237804' },
  ];

  const daily = data?.daily ?? [];
  const maxDaily = Math.max(1, ...daily.map((d) => d.count));
  const sumDaily = daily.reduce((s, d) => s + Number(d.count), 0);
  const peak = daily.reduce(
    (best, d) => (Number(d.count) > Number(best?.count ?? 0) ? d : best),
    daily[0],
  );
  const avgDaily = daily.length ? Math.round(sumDaily / daily.length) : 0;

  const byType = data?.byType ?? [];
  const maxType = Math.max(1, ...byType.map((x) => Number(x.count)));
  const totalType = Math.max(
    1,
    byType.reduce((s, x) => s + Number(x.count), 0),
  );

  const topNotes = data?.topNotes ?? [];
  const maxNote = Math.max(1, ...topNotes.map((n) => Number(n.count)));
  const topPaths = data?.topPaths ?? [];
  const maxPath = Math.max(1, ...topPaths.map((p) => Number(p.count)));
  const errorTypes = useMemo(
    () => byType.filter((x) => x.type.includes('error') || x.type === 'unhandled_rejection'),
    [byType],
  );

  return (
    <div className="mx-auto max-w-[1200px] px-6 mobile-pad py-10">
      {/* 顶栏 */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <Title level={2} className="!mb-1">
            {t('analytics.title')}
          </Title>
          <Paragraph type="secondary" className="!mb-0">
            {t('analytics.subtitle')}
          </Paragraph>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-[color:var(--text-secondary)]">
            {t('analytics.prevCompare')}
          </span>
          <Select
            value={days}
            onChange={setDays}
            options={[
              { value: 1, label: `1 ${t('analytics.days')}` },
              { value: 7, label: `7 ${t('analytics.days')}` },
              { value: 14, label: `14 ${t('analytics.days')}` },
              { value: 30, label: `30 ${t('analytics.days')}` },
            ]}
            className="!w-36"
          />
        </div>
      </div>

      {isLoading && (
        <div className="p-16 text-center">
          <Spin />
        </div>
      )}
      {isError && <Paragraph type="danger">{t('analytics.empty')}</Paragraph>}

      {data && (
        <>
          {/* 概览卡：图标 + 数值 + 环比 */}
          <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {cards.map((c) => (
              <div
                key={c.label}
                className="rounded-xl border border-[color:var(--border)] bg-[color:var(--surface)] p-5"
              >
                <div className="flex items-center justify-between">
                  <span className="stat-label">{c.label}</span>
                  <span className="text-lg" style={{ opacity: 0.75 }}>
                    {c.icon}
                  </span>
                </div>
                <div className="stat-value !flex !items-baseline !gap-2">
                  <span>{c.value.toLocaleString()}</span>
                  {c.d && (
                    <span
                      className={`text-xs font-normal ${c.d.up ? 'text-green-600' : c.d.text === '0%' ? 'text-gray-400' : 'text-red-500'}`}
                    >
                      {c.d.up ? '▲' : c.d.text === '0%' ? '—' : '▼'} {c.d.text}
                    </span>
                  )}
                </div>
                <div className="mt-2 h-1 w-12 rounded-full" style={{ background: c.color }} />
              </div>
            ))}
          </div>

          {/* 每日趋势：渐变柱状 + 汇总行 */}
          <Panel
            title={t('analytics.daily')}
            extra={
              <span className="flex flex-wrap justify-end gap-x-4 gap-y-1 text-xs text-[color:var(--text-secondary)]">
                <span>Σ {sumDaily.toLocaleString()}</span>
                <span>
                  {t('analytics.avg')} {avgDaily.toLocaleString()}
                </span>
                {peak && (
                  <span>
                    {t('analytics.peak')} {peak.date.slice(5)} ({peak.count})
                  </span>
                )}
              </span>
            }
          >
            {daily.length === 0 ? (
              <Text type="secondary">{t('analytics.empty')}</Text>
            ) : (
              <div className="flex h-56 items-end gap-1">
                {daily.map((d) => (
                  <div
                    key={d.date}
                    className="group relative flex flex-1 flex-col items-center justify-end"
                    title={`${d.date}: ${d.count}`}
                  >
                    <span className="mb-1 text-[10px] text-gray-400 opacity-0 transition-opacity group-hover:opacity-100">
                      {d.count}
                    </span>
                    <div
                      className="w-full rounded-t transition-opacity group-hover:opacity-100"
                      style={{
                        height: `${Math.max(2, (Number(d.count) / maxDaily) * 100)}%`,
                        background:
                          'linear-gradient(to top, color-mix(in srgb, var(--brand) 45%, transparent), var(--brand))',
                        opacity: 0.85,
                      }}
                    />
                    <span className="mt-1 text-[9px] text-gray-300">
                      {daily.length > 20
                        ? Number(d.date.slice(8))
                          ? d.date.slice(8)
                          : d.date.slice(5)
                        : d.date.slice(5)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          {/* 双列：事件分布 | 热门文章 */}
          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <Panel title={t('analytics.byType')}>
              {byType.length === 0 ? (
                <Text type="secondary">{t('analytics.empty')}</Text>
              ) : (
                <div className="space-y-4">
                  {byType.map((x) => {
                    const count = Number(x.count);
                    return (
                      <div key={x.type}>
                        <div className="mb-1 flex items-center justify-between text-sm">
                          <span className="flex items-center gap-2">
                            <span
                              className="inline-block h-2.5 w-2.5 rounded-full"
                              style={{ background: EVENT_COLORS[x.type] ?? '#888' }}
                            />
                            <code className="text-xs">{x.type}</code>
                          </span>
                          <Text className="!text-xs !text-gray-500">
                            {count.toLocaleString()} · {Math.round((count / totalType) * 100)}%
                          </Text>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-slate-800">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${(count / maxType) * 100}%`,
                              background: EVENT_COLORS[x.type] ?? '#888',
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>

            <Panel title={t('analytics.topNotes')}>
              {topNotes.length === 0 ? (
                <Text type="secondary">{t('analytics.empty')}</Text>
              ) : (
                <div className="space-y-2.5">
                  {topNotes.map((n, i) => (
                    <div key={n.slug ?? i} className="flex items-center gap-3">
                      <span
                        className={`w-5 shrink-0 text-center text-xs font-bold ${i < 3 ? 'text-[color:var(--brand)]' : 'text-gray-300'}`}
                      >
                        {i + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <Link
                          to={n.slug ? `/notes/${n.slug}` : '#'}
                          className="block truncate text-sm no-underline hover:text-[color:var(--brand)]"
                        >
                          {n.slug ? `/notes/${n.slug}` : '—'}
                        </Link>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-100 dark:bg-slate-800">
                          <div
                            className="h-full rounded-full bg-[color:var(--brand)]"
                            style={{ width: `${(Number(n.count) / maxNote) * 100}%`, opacity: 0.7 }}
                          />
                        </div>
                      </div>
                      <Tag>{n.count}</Tag>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          {/* 双列：热门页面 | 错误统计 */}
          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <Panel title={t('analytics.topPaths')}>
              {topPaths.length === 0 ? (
                <Text type="secondary">{t('analytics.empty')}</Text>
              ) : (
                <div className="space-y-2.5">
                  {topPaths.map((p, i) => (
                    <div key={p.path} className="flex items-center gap-3">
                      <span
                        className={`w-5 shrink-0 text-center text-xs font-bold ${i < 3 ? 'text-[color:var(--brand)]' : 'text-gray-300'}`}
                      >
                        {i + 1}
                      </span>
                      <code className="min-w-0 flex-1 truncate text-xs">{p.path}</code>
                      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-gray-100 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-[color:var(--brand)]"
                          style={{ width: `${(Number(p.count) / maxPath) * 100}%`, opacity: 0.6 }}
                        />
                      </div>
                      <Tag>{p.count}</Tag>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel
              title={t('analytics.errors')}
              extra={errorCount > 0 ? <Tag color="red">{errorCount}</Tag> : undefined}
            >
              {errorTypes.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-6 text-center">
                  <span className="text-2xl">✅</span>
                  <Text type="secondary" className="!mt-2">
                    {t('analytics.noErrors')}
                  </Text>
                </div>
              ) : (
                <div className="space-y-3">
                  {errorTypes.map((x) => (
                    <div
                      key={x.type}
                      className="flex items-center justify-between rounded-lg bg-red-50 px-3 py-2 dark:bg-red-950/30"
                    >
                      <code className="text-xs text-red-600 dark:text-red-400">{x.type}</code>
                      <Tag color="red">{x.count}</Tag>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          {/* 最近事件明细 */}
          <div className="mt-6">
            <Panel title={t('analytics.recent')}>
              <Table
                size="small"
                pagination={false}
                rowKey="id"
                dataSource={data.recent}
                locale={{ emptyText: t('analytics.empty') }}
                columns={[
                  {
                    title: t('analytics.byType'),
                    dataIndex: 'type',
                    width: 150,
                    render: (v: string) => (
                      <Tag
                        style={
                          EVENT_COLORS[v]
                            ? {
                                background: EVENT_COLORS[v],
                                color: '#fff',
                                borderColor: EVENT_COLORS[v],
                              }
                            : undefined
                        }
                      >
                        {v}
                      </Tag>
                    ),
                  },
                  {
                    title: 'Path',
                    dataIndex: 'path',
                    render: (v: string) => <code className="text-xs">{v}</code>,
                  },
                  {
                    title: 'Session',
                    dataIndex: 'sessionId',
                    width: 120,
                    render: (v: string) => (
                      <Text className="!text-xs !text-gray-400">{v.slice(0, 8)}…</Text>
                    ),
                  },
                  {
                    title: 'Time',
                    dataIndex: 'createdAt',
                    width: 180,
                    render: (v: string) => (
                      <Text className="!text-xs !text-gray-500">
                        {new Date(v).toLocaleString()}
                      </Text>
                    ),
                  },
                ]}
              />
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
