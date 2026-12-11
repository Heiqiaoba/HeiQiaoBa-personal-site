/**
 * 门户入口胶囊：博客与 EMS 统一样式，放在页面左上角，用于跳转项目门户。
 * 样式：渐变边框 + 渐变文字 + 外链箭头；新标签页打开，不影响当前站点。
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
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-transparent bg-gradient-to-r from-[#f59e0b] to-[#ec4899] p-[1px] shadow-sm transition hover:shadow-md"
    >
      <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-xs font-medium text-transparent bg-clip-text bg-gradient-to-r from-[#f59e0b] to-[#ec4899] dark:!bg-[#1f1f1f]">
        <span aria-hidden>🚀</span>
        {t('portal.badge')}
        <span aria-hidden className="text-[10px]">↗</span>
      </span>
    </a>
  );
}
