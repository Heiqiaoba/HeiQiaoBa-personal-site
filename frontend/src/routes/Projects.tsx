/**
 * 项目页：静态中英双语内容（从 i18n 字典读取）。
 */
import { useI18n } from '@/i18n';
import { Typography } from 'antd';

const { Title, Paragraph, Text } = Typography;

// href 为可选项：填了就渲染成可点击的外链卡片（新标签页打开）。
const projects = [
  { name: 'projects.p1.name', desc: 'projects.p1.desc', stack: 'projects.p1.stack', icon: '✦' },
  { name: 'projects.p2.name', desc: 'projects.p2.desc', stack: 'projects.p2.stack', icon: '◈' },
  { name: 'projects.p3.name', desc: 'projects.p3.desc', stack: 'projects.p3.stack', icon: '❋' },
  {
    name: 'projects.p4.name',
    desc: 'projects.p4.desc',
    stack: 'projects.p4.stack',
    icon: '◉',
    href: 'https://heiqiaoba-status.onrender.com',
  },
] as const;

export function Projects() {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-[860px] px-6 mobile-pad py-14">
      <Title level={1} className="!text-[2.2rem]">{t('projects.title')}</Title>
      <Paragraph type="secondary" className="!mb-10">{t('projects.intro')}</Paragraph>
      <div className="space-y-5">
        {projects.map((p) => {
          const body = (
            <div className="flex items-start gap-4">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[color:var(--brand-soft)] text-xl text-[color:var(--brand)]">
                {p.icon}
              </span>
              <div className="min-w-0">
                <Title level={4} className="!mb-2 !text-[color:var(--text)]">
                  {t(p.name)}
                  {'href' in p && p.href && (
                    <span className="ml-2 !text-sm !font-normal !text-[color:var(--brand)]" aria-hidden="true">
                      ↗
                    </span>
                  )}
                </Title>
                <Paragraph className="!mb-3 !leading-[1.8] !text-[color:var(--text-secondary)]">{t(p.desc)}</Paragraph>
                <Text className="!text-xs !text-[color:var(--text-muted)]">{t(p.stack)}</Text>
              </div>
            </div>
          );
          const className = 'rounded-xl border border-[color:var(--border)] bg-[color:var(--surface)] p-6 transition-shadow hover:shadow-sm';
          return 'href' in p && p.href ? (
            <a key={p.name} href={p.href} target="_blank" rel="noopener noreferrer" className={`block ${className}`}>
              {body}
            </a>
          ) : (
            <div key={p.name} className={className}>
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
}
