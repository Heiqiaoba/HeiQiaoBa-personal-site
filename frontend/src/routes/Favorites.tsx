import { useNotes } from '@/api/notes';
/**
 * 我的收藏（稍后读）增强版：
 * - 分组管理：新建分组、删除分组（组内收藏回默认组）、移动收藏到分组
 * - 导入/导出：JSON 备份与恢复（合并去重）
 * 数据结构见 lib/favorites.ts（localStorage 持久化，兼容旧版纯 slug 数组）。
 */
import { useI18n } from '@/i18n';
import { type FavData, favorites } from '@/lib/favorites';
import { Button, Empty, Input, Modal, Select, Tag, Typography, message } from 'antd';
import { useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';

const { Title, Paragraph, Text } = Typography;

export function Favorites() {
  const { t } = useI18n();
  const data = useSyncExternalStore(
    favorites.subscribe,
    favorites.getSnapshot,
    favorites.getSnapshot,
  );
  // 拉取全部已发布笔记再按收藏 slug 过滤（个人站量小，足够）
  const { data: allNotes, isLoading } = useNotes({ page: 1, pageSize: 100 });
  const [activeGroup, setActiveGroup] = useState<string>('');
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const importTextRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const allSlugs = favorites.allSlugs(data);
  const groups = activeGroup ? data.groups.filter((g) => g.name === activeGroup) : data.groups;
  const items = (allNotes?.items ?? []).filter((n) => groups.some((g) => g.slugs.includes(n.slug)));

  const onExport = () => {
    const blob = new Blob([favorites.exportJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `favorites-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const onImportFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const ok = favorites.importJson(String(reader.result));
      message.success(ok ? t('fav.imported') : t('fav.importFailed'));
      setImportOpen(false);
    };
    reader.readAsText(file);
  };

  const groupOf = (slug: string) => data.groups.find((g) => g.slugs.includes(slug))?.name;

  return (
    <div className="mx-auto max-w-[1080px] px-6 mobile-pad py-12">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <Title level={1} className="!mb-0 !text-3xl">
          {t('fav.title')}
        </Title>
        <div className="flex gap-2">
          <Button size="small" onClick={() => setNewGroupOpen(true)}>
            {t('fav.newGroup')}
          </Button>
          <Button size="small" onClick={onExport}>
            {t('fav.export')}
          </Button>
          <Button size="small" onClick={() => setImportOpen(true)}>
            {t('fav.import')}
          </Button>
        </div>
      </div>
      <Paragraph type="secondary">{t('fav.subtitle')}</Paragraph>

      {/* 分组标签筛选 */}
      <div className="mb-6 flex flex-wrap gap-2">
        <Tag
          className="cursor-pointer !py-1"
          color={!activeGroup ? 'blue' : undefined}
          onClick={() => setActiveGroup('')}
        >
          {t('fav.all')} ({allSlugs.length})
        </Tag>
        {data.groups.map((g) => (
          <Tag
            key={g.name}
            className="cursor-pointer !py-1"
            color={activeGroup === g.name ? 'blue' : undefined}
            onClick={() => setActiveGroup(g.name === activeGroup ? '' : g.name)}
          >
            {g.name} ({g.slugs.length})
            {g.name !== '默认' && (
              <Button
                type="text"
                size="small"
                className="!px-1 !py-0 !text-xs"
                danger
                onClick={(e) => {
                  e.stopPropagation();
                  favorites.deleteGroup(g.name);
                }}
              >
                {t('admin.delete')}
              </Button>
            )}
          </Tag>
        ))}
      </div>

      {isLoading && <Paragraph type="secondary">{t('admin.loading')}</Paragraph>}
      {!isLoading && items.length === 0 && <Empty description={t('fav.empty')} />}

      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((note) => (
          <div
            key={note.id}
            className="flex flex-col rounded-xl border border-[color:var(--border)] bg-[color:var(--surface)] p-5"
          >
            <Link to={`/notes/${note.slug}`} className="no-underline">
              <Title level={4} className="!mb-2 !text-base !leading-snug !text-[color:var(--text)]">
                {note.title}
              </Title>
              <Paragraph className="!mb-3 !line-clamp-2 !text-sm !text-[color:var(--text-secondary)]">
                {note.summary || note.content.replace(/[#*`>\[\]]/g, '').slice(0, 100)}
              </Paragraph>
            </Link>
            <div className="mt-auto flex items-center justify-between gap-2">
              {/* 移动到分组 */}
              <Select
                size="small"
                className="!w-28"
                value={groupOf(note.slug)}
                onChange={(to) => {
                  const from = groupOf(note.slug);
                  if (from) favorites.moveTo(note.slug, from, to);
                }}
                options={data.groups.map((g) => ({ value: g.name, label: g.name }))}
              />
              <Button size="small" type="link" danger onClick={() => favorites.remove(note.slug)}>
                {t('fav.remove')}
              </Button>
            </div>
          </div>
        ))}
      </div>

      {/* 新建分组 */}
      <Modal
        title={t('fav.newGroup')}
        open={newGroupOpen}
        onCancel={() => setNewGroupOpen(false)}
        onOk={() => {
          const name = newGroupName.trim();
          if (!name) return;
          favorites.createGroup(name);
          setNewGroupName('');
          setNewGroupOpen(false);
        }}
        okText={t('admin.save')}
      >
        <Input
          value={newGroupName}
          onChange={(e) => setNewGroupName(e.target.value)}
          placeholder={t('fav.groupName')}
          maxLength={30}
          onPressEnter={() => {
            const name = newGroupName.trim();
            if (!name) return;
            favorites.createGroup(name);
            setNewGroupName('');
            setNewGroupOpen(false);
          }}
        />
      </Modal>

      {/* 导入 */}
      <Modal
        title={t('fav.import')}
        open={importOpen}
        onCancel={() => setImportOpen(false)}
        footer={null}
      >
        <Paragraph type="secondary">{t('fav.importHint')}</Paragraph>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportFile(f);
          }}
        />
        <Button block onClick={() => fileRef.current?.click()}>
          {t('fav.importFile')}
        </Button>
        <Paragraph type="secondary" className="!mt-4">
          {t('fav.importPaste')}
        </Paragraph>
        <textarea
          ref={importTextRef}
          className="w-full rounded-lg border border-[color:var(--border)] p-2 text-xs"
          rows={6}
        />
        <Button
          block
          className="!mt-2"
          onClick={() => {
            const ok = favorites.importJson(importTextRef.current?.value ?? '');
            message.success(ok ? t('fav.imported') : t('fav.importFailed'));
            if (ok) setImportOpen(false);
          }}
        >
          {t('fav.import')}
        </Button>
      </Modal>
    </div>
  );
}
