/**
 * 关于页：静态中英双语内容（从 i18n 字典读取），深浅主题适配。
 */
import { useI18n } from '@/i18n';
import { openMail } from '@/lib/contact';
import { Typography } from 'antd';

const { Title, Paragraph } = Typography;

export function About() {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-[720px] px-6 mobile-pad py-14">
      <Title level={1} className="!text-[2.2rem]">
        {t('about.title')}
      </Title>
      <Paragraph className="!text-lg !leading-[1.9] !text-[color:var(--text)]">
        {t('about.intro')}
      </Paragraph>
      <div className="mt-8 space-y-5 !leading-[1.9] text-[color:var(--text-secondary)]">
        <Paragraph>{t('about.p1')}</Paragraph>
        <Paragraph>{t('about.p2')}</Paragraph>
        <Paragraph>{t('about.p3')}</Paragraph>
      </div>
      <div className="mt-10 border-t border-[color:var(--border)] pt-6">
        <Title level={4}>{t('about.contact')}</Title>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={openMail}
            title={t('about.email')}
            className="inline-flex items-center gap-2 rounded-full border border-[color:var(--border)] bg-[color:var(--surface)] px-4 py-2 text-sm font-semibold text-[color:var(--brand)] transition hover:border-[color:var(--brand)]"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              width="16"
              height="16"
              aria-hidden="true"
            >
              <rect x="2" y="4" width="20" height="16" rx="2" />
              <path d="m2 6 10 7 10-7" />
            </svg>
            {t('about.email')}
          </button>
          <a
            href="https://github.com/Heiqiaoba"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-full border border-[color:var(--border)] bg-[color:var(--surface)] px-4 py-2 text-sm font-semibold text-[color:var(--brand)] transition hover:border-[color:var(--brand)]"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              width="16"
              height="16"
              aria-hidden="true"
            >
              <path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.9a3.4 3.4 0 0 0-.9-2.6c3-.3 6.2-1.5 6.2-6.8A5.2 5.2 0 0 0 19.1 3 4.8 4.8 0 0 0 19 0S17.8-.4 15 2a13.4 13.4 0 0 0-7 0C5.2-.4 4 0 4 0a4.8 4.8 0 0 0-.1 3A5.2 5.2 0 0 0 2.7 7.7c0 5.3 3.2 6.5 6.2 6.8A3.4 3.4 0 0 0 8 17v4" />
            </svg>
            GitHub
          </a>
        </div>
      </div>
    </div>
  );
}
