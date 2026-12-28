/**
 * 门户入口胶囊：博客与 EMS 统一样式，放在页面左上角，用于跳转作品集。
 * 样式：实心渐变背景 + 白色文字/图标，新标签页打开，不影响当前站点。
 */
import { useI18n } from '@/i18n';
import { PORTAL_URL } from '@/lib/portal';

export function PortalBadge() {
  const { t } = useI18n();
  return (
    <a
      href={PORTAL_URL}
      target="_blank"
      rel="noopener noreferrer"
      title={t('portal.badge')}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-r from-amber-500 to-pink-500 px-2.5 py-1 text-xs font-medium text-white shadow-sm transition hover:shadow-md hover:brightness-110"
    >
      <span aria-hidden>🚀</span>
      <span>{t('portal.badge')}</span>
      <span aria-hidden className="text-[10px] opacity-80">
        ↗
      </span>
    </a>
  );
}
