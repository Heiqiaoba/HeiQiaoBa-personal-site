/**
 * 写作台布局：左侧固定侧边栏 + 右侧内容区（参考 vanBlog 后台布局）。
 * 桌面端显示固定侧边栏；移动端（<768px）改为顶部条 + 汉堡抽屉导航，
 * 解决原来窄屏侧边栏 display:none 导致后台无导航入口的问题。
 */
import { useI18n } from '@/i18n';
import { usePermissions } from '@/lib/permissions';
import { MenuOutlined } from '@ant-design/icons';
import { Button, Drawer } from 'antd';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AgentChatWidget } from './AgentChatWidget';

/** 侧边栏项的 i18n key 类型 */
type NavKey = Parameters<ReturnType<typeof useI18n>['t']>[0];

/** 侧边栏项：perm 为 null 表示所有能进写作台的人可见 */
const NAV: ReadonlyArray<{
  to: string;
  key: NavKey;
  icon: string;
  end: boolean;
  perm: string | null;
}> = [
  { to: '/write', key: 'desk.nav.overview', icon: '◫', end: true, perm: null },
  { to: '/write/articles', key: 'desk.nav.articles', icon: '▤', end: false, perm: 'note:read' },
  { to: '/write/drafts', key: 'desk.nav.drafts', icon: '◱', end: false, perm: 'note:read' },
  { to: '/write/images', key: 'images.title', icon: '▧', end: false, perm: 'image:read' },
  {
    to: '/write/analytics',
    key: 'desk.nav.analytics',
    icon: '◈',
    end: false,
    perm: 'analytics:read',
  },
  { to: '/write/users', key: 'users.title', icon: '♙', end: false, perm: 'user:read' },
  { to: '/write/roles', key: 'roles.title', icon: '◈', end: false, perm: 'role:read' },
  { to: '/write/permissions', key: 'perms.title', icon: '⚑', end: false, perm: 'permission:read' },
  { to: '/write/audit', key: 'audit.title', icon: '▣', end: false, perm: 'audit:read' },
  // 账户设置仅管理员可见（只读体验账号不显示）
  { to: '/write/settings', key: 'settings.title', icon: '⚙', end: false, perm: '__admin__' },
];

export function DeskLayout({ children }: { children: ReactNode }) {
  const { t, lang, setLang } = useI18n();
  const { pathname } = useLocation();
  const { has, isAdmin } = usePermissions();
  const [menuOpen, setMenuOpen] = useState(false);
  const visibleNav = NAV.filter(
    (item) => item.perm === null || (item.perm === '__admin__' ? isAdmin : has(item.perm)),
  );

  const isActive = (to: string, end: boolean) => (end ? pathname === to : pathname.startsWith(to));

  /** 侧边栏内容：桌面与移动抽屉共用，避免两处维护 */
  const navContent = (
    <>
      <div className="mb-6 flex items-center gap-2 px-3">
        <span className="text-xl text-[color:var(--brand)]">✦</span>
        <span className="text-base font-semibold text-gray-800 dark:!text-gray-100">
          {t('nav.write')}
        </span>
        {!isAdmin && (
          <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-700">
            {t('desk.readOnly')}
          </span>
        )}
      </div>
      <nav className="flex flex-col gap-1">
        {visibleNav.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            onClick={() => setMenuOpen(false)}
            className={`desk-nav-item ${isActive(item.to, item.end) ? 'active' : ''}`}
          >
            <span className="w-5 text-center">{item.icon}</span>
            {t(item.key)}
          </Link>
        ))}
        <div className="my-4 border-t border-gray-100 dark:!border-gray-700" />
        <Link to="/" onClick={() => setMenuOpen(false)} className="desk-nav-item">
          <span className="w-5 text-center">←</span>
          {t('desk.nav.site')}
        </Link>
      </nav>
      <Button
        type="text"
        size="small"
        className="absolute bottom-6 left-6"
        onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
      >
        {t('lang.switch')}
      </Button>
    </>
  );

  return (
    <div className="desk-layout">
      {/* 桌面侧边栏 */}
      <aside className="desk-sidebar">{navContent}</aside>

      {/* 移动端顶部条：汉堡菜单 + 当前页名 */}
      <div className="desk-mobile-bar">
        <Button
          type="text"
          aria-label="open desk menu"
          icon={<MenuOutlined />}
          onClick={() => setMenuOpen(true)}
        />
        <span className="font-semibold text-[color:var(--text)]">
          {t(visibleNav.find((item) => isActive(item.to, item.end))?.key ?? 'nav.write')}
        </span>
        <Button type="text" size="small" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>
          {t('lang.switch')}
        </Button>
      </div>

      <main className="min-w-0 bg-[color:var(--bg)]">{children}</main>

      {/* 移动端抽屉导航 */}
      <Drawer
        title={t('nav.write')}
        placement="left"
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        width={260}
      >
        {navContent}
      </Drawer>

      {/* 管理员专属 Agent 演示浮窗：只读体验账号与前台访客完全不可见 */}
      {isAdmin && import.meta.env.VITE_ENABLE_AGENT !== 'false' && <AgentChatWidget />}
    </div>
  );
}
