import {
  useAdminNote,
  useCreateNote,
  useImages,
  useNoteVersions,
  useRestoreVersion,
  useUpdateNote,
} from '@/api/notes';
import { MarkdownEditor } from '@/components/MarkdownEditor';
/**
 * 笔记编辑器（全屏）：基础信息 + ByteMD 编辑器（GFM/公式/高亮/图片上传）。
 * Ctrl/Cmd+S 保存，slug 自动生成，字数与阅读时间统计。
 */
import { useI18n } from '@/i18n';
import {
  Button,
  Checkbox,
  Form,
  Input,
  List,
  Modal,
  Popconfirm,
  Select,
  Space,
  Spin,
  Typography,
  message,
} from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

const { Title, Text, Paragraph } = Typography;

type FormValues = {
  slug: string;
  title: string;
  summary?: string;
  coverImage?: string;
  series?: string;
  isPinned?: boolean;
  content: string;
  status: 'draft' | 'published';
  tags?: string[];
};

function slugFromTitle(title: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
  if (ascii) return ascii.slice(0, 100);
  return (
    Array.from(title)
      .slice(0, 12)
      .map((c) => c.codePointAt(0)?.toString(36) ?? '')
      .join('-')
      .slice(0, 100) || 'note'
  );
}

export function NoteEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t } = useI18n();
  const [form] = Form.useForm<FormValues>();
  const isNew = !id;
  const { data: note, isLoading } = useAdminNote(id ?? '');
  const { data: images } = useImages();
  const create = useCreateNote();
  const update = useUpdateNote();
  const [ready, setReady] = useState(isNew);
  const [content, setContent] = useState('');
  const [title, setTitle] = useState('');
  const [autosaved, setAutosaved] = useState(false);
  const [versionOpen, setVersionOpen] = useState(false);
  const { data: versions, isLoading: versionsLoading } = useNoteVersions(id);
  const restore = useRestoreVersion(id ?? '');
  const draftKey = `note-draft-${id ?? 'new'}`;

  useEffect(() => {
    if (note) {
      // 优先恢复本地草稿（若比服务器内容更新），否则用服务器内容
      let initial = {
        slug: note.slug,
        title: note.title,
        summary: note.summary,
        coverImage: note.coverImage,
        series: note.series,
        isPinned: note.isPinned,
        content: note.content,
        status: note.status,
        tags: note.tags,
      };
      try {
        const cached = JSON.parse(localStorage.getItem(draftKey) ?? 'null');
        if (cached?.content && cached.content !== note.content) {
          initial = { ...initial, ...cached };
          message.info(t('draft.restored'));
        }
      } catch {
        /* ignore */
      }
      form.setFieldsValue(initial);
      setContent(initial.content);
      setTitle(initial.title);
      setReady(true);
    }
  }, [note, form, draftKey, t]);

  // 自动保存：内容或表单变化后 3 秒写入 localStorage
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      const values = form.getFieldsValue();
      localStorage.setItem(
        draftKey,
        JSON.stringify({ ...values, content, title, savedAt: Date.now() }),
      );
      setAutosaved(true);
      setTimeout(() => setAutosaved(false), 2000);
    }, 3000);
    return () => clearTimeout(timer);
  }, [content, title, ready, form, draftKey]);

  // 保存成功后清除本地草稿
  const clearDraft = useCallback(() => localStorage.removeItem(draftKey), [draftKey]);

  const wordCount = content.replace(/\s/g, '').length;
  const readMinutes = Math.max(1, Math.ceil(wordCount / 400));

  const onFinish = useCallback(
    async (values: FormValues) => {
      // content 由 MarkdownEditor 的 React state 管理，不在 antd Form 里，
      // 所以必须显式带上，否则提交时是 undefined → 后端 400。
      const payload = {
        slug: values.slug,
        title: values.title,
        summary: values.summary ?? '',
        coverImage: values.coverImage ?? '',
        series: values.series ?? '',
        isPinned: values.isPinned ?? false,
        content: content || values.content || '',
        status: values.status,
        tags: values.tags ?? [],
      };
      try {
        if (isNew) await create.mutateAsync(payload);
        else await update.mutateAsync({ ...payload, id: id ?? '' });
        clearDraft();
        message.success(t('admin.saved'));
        navigate('/write');
      } catch {
        // api 客户端已统一处理错误
      }
    },
    [isNew, create, update, content, id, clearDraft, t, navigate],
  );

  // Ctrl/Cmd+S 保存
  const saveShortcut = useCallback(() => {
    void form
      .validateFields()
      .then((values) => onFinish(values))
      .catch(() => {});
  }, [form, onFinish]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        saveShortcut();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [saveShortcut]);

  if (isLoading || !ready)
    return (
      <div className="p-16 text-center">
        <Spin />
      </div>
    );

  return (
    <div className="min-h-screen bg-[color:var(--bg)] px-6 py-8 mobile-pad">
      <div className="mx-auto max-w-[1100px]">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <Title level={2} className="!mb-0">
            {isNew ? t('admin.new') : t('admin.edit')}
          </Title>
          <Space wrap size="small">
            <Text type="secondary" className="!text-xs">
              {wordCount} {t('desk.words')} · {readMinutes} {t('desk.readTime')} ·{' '}
              {autosaved ? t('draft.saved') : t('draft.autosave')}
            </Text>
            <Button onClick={() => navigate('/write')}>{t('admin.cancel')}</Button>
            {!isNew && <Button onClick={() => setVersionOpen(true)}>{t('versions.title')}</Button>}
            <Button
              type="primary"
              onClick={saveShortcut}
              loading={create.isPending || update.isPending}
            >
              {t('admin.save')} (⌘S)
            </Button>
          </Space>
        </div>

        <div className="mb-6 rounded-xl border border-[color:var(--border)] bg-white p-5">
          <Form
            form={form}
            layout="vertical"
            onFinish={onFinish}
            initialValues={{ status: 'draft', tags: [] }}
          >
            <div className="grid gap-4 md:grid-cols-2">
              <Form.Item
                label={t('admin.titleField')}
                name="title"
                rules={[{ required: true, max: 200 }]}
              >
                <Input value={title} onChange={(e) => setTitle(e.target.value)} />
              </Form.Item>
              <Form.Item
                label={t('admin.slug')}
                name="slug"
                rules={[{ required: true, pattern: /^[a-z0-9-]+$/ }]}
              >
                <Input
                  addonAfter={
                    <Button
                      type="link"
                      size="small"
                      className="!px-1 !py-0"
                      onClick={() => form.setFieldValue('slug', slugFromTitle(title))}
                    >
                      {t('desk.generateSlug')}
                    </Button>
                  }
                />
              </Form.Item>
            </div>
            <Form.Item label={t('admin.summary')} name="summary">
              <Input.TextArea rows={2} maxLength={500} />
            </Form.Item>
            <Form.Item label={t('admin.coverImage')} name="coverImage">
              <Select
                allowClear
                showSearch
                placeholder={t('admin.coverImageHint')}
                optionFilterProp="label"
                options={images?.map((img) => ({ value: img.url, label: img.name })) ?? []}
              />
            </Form.Item>
            <Form.Item noStyle shouldUpdate={(prev, cur) => prev.coverImage !== cur.coverImage}>
              {({ getFieldValue }) => {
                const cover = getFieldValue('coverImage') as string | undefined;
                return cover ? (
                  <div className="mb-4">
                    <img src={cover} alt="cover" className="h-32 rounded-lg object-cover" />
                  </div>
                ) : null;
              }}
            </Form.Item>
            <div className="grid gap-4 sm:grid-cols-2">
              <Form.Item label={t('admin.status')} name="status">
                <Select
                  options={[
                    { value: 'draft', label: t('admin.status.draft') },
                    { value: 'published', label: t('admin.status.published') },
                  ]}
                />
              </Form.Item>
              <Form.Item label={t('admin.tagsField')} name="tags">
                <Select mode="tags" tokenSeparators={[',']} />
              </Form.Item>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Form.Item label={t('admin.series')} name="series">
                <Input placeholder={t('admin.seriesHint')} maxLength={100} />
              </Form.Item>
              <Form.Item label={t('admin.pinned')} name="isPinned" valuePropName="checked">
                <Checkbox>{t('admin.pinnedHint')}</Checkbox>
              </Form.Item>
            </div>
          </Form>
        </div>

        <div className="rounded-xl border border-[color:var(--border)] bg-white p-4">
          <MarkdownEditor value={content} onChange={setContent} />
        </div>

        <Modal
          title={t('versions.title')}
          open={versionOpen}
          onCancel={() => setVersionOpen(false)}
          footer={null}
          width={640}
        >
          <Paragraph type="secondary">{t('versions.hint')}</Paragraph>
          {versionsLoading && <Spin />}
          <List
            dataSource={versions ?? []}
            locale={{ emptyText: t('versions.empty') }}
            renderItem={(v) => (
              <List.Item
                actions={[
                  <Popconfirm
                    key="restore"
                    title={t('versions.restoreConfirm')}
                    onConfirm={() => {
                      restore.mutate(v.id, {
                        onSuccess: () => {
                          message.success(t('versions.restored'));
                          setVersionOpen(false);
                        },
                      });
                    }}
                  >
                    <Button type="link" size="small" loading={restore.isPending}>
                      {t('versions.restore')}
                    </Button>
                  </Popconfirm>,
                ]}
              >
                <List.Item.Meta
                  title={`${v.title} · ${new Date(v.createdAt).toLocaleString()}`}
                  description={`${v.content.replace(/[#*`>\[\]]/g, '').slice(0, 80)}…`}
                />
              </List.Item>
            )}
          />
        </Modal>
      </div>
    </div>
  );
}
