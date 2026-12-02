/**
 * 全局应用头部：站名、语言切换与会话操作区。
 * 桌面端（sm+）显示水平导航；移动端显示汉堡菜单，点击展开抽屉式导航。
 * 站名与登录/退出文案走 i18n。
 */
import { useI18n } from '@/i18n';
import { signOutAndClear, useSession } from '@/lib/auth-client';
import { usePermissions } from '@/lib/permissions';
import { useTheme } from '@/theme';
import { LogoutOutlined, MenuOutlined, SearchOutlined } from '@ant-design/icons';
import { Button, Drawer, Layout, Space, Typography } from 'antd';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';

const { Header } = Layout;
const { Title, Text } = Typography;

/** 导航项集中定义，桌面导航与移动抽屉共用 */
const NAV_ITEMS = [
  { to: '/notes', key: 'home.notes' },
  { to: '/tags', key: 'tags.title' },
  { to: '/favorites', key: 'fav.title' },
  { to: '/archives', key: 'archive.title' },
  { to: '/projects', key: 'home.projects' },
  { to: '/about', key: 'home.about' },
] as const;

export function AppHeader() {
  const { data: session } = useSession();
  const { hasAny, data: perms } = usePermissions();
  const canEnterDesk = hasAny('note:read', 'note:create', 'image:read', 'analytics:read', 'user:read', 'role:read', 'permission:read');
  // 只读体验账号看不到账户设置入口（且不改密码，后端 app.ts 同样拦截）
  const isViewer = perms?.role === 'viewer';
  const { mode, toggle } = useTheme();
  const { t, lang, setLang } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();

  const navLinkClass = (to: string) =>
    `rounded px-2 py-1 text-sm no-underline hover:text-[color:var(--brand)] ${pathname === to ? 'text-[color:var(--brand)]' : 'text-gray-600 dark:!text-gray-300'}`;

  const closeMenu = () => setMenuOpen(false);

  return (
    <Header className="flex items-center justify-between !border-b !border-black/5 !bg-white/90 !px-6 !shadow-none">
      <div className="flex items-center gap-6">
        {/* 移动端汉堡按钮 */}
        <Button
          type="text"
          className="!px-1 sm:!hidden"
          aria-label="open menu"
          icon={<MenuOutlined style={{ fontSize: 18 }} />}
          onClick={() => setMenuOpen(true)}
        />
        <Link to="/" className="flex items-center gap-2">
          <Title level={4} className="!m-0 !font-semibold !tracking-tight">
            {t('site.name')}
          </Title>
        </Link>
        <nav className="hidden items-center gap-1 sm:flex">
          {NAV_ITEMS.map((item) => (
            <Link key={item.to} to={item.to} className={navLinkClass(item.to)}>{t(item.key)}</Link>
          ))}
        </nav>
      </div>
      <Space size="small">
        <Link to="/search">
          <Button type="text" size="small" aria-label="search" icon={<SearchOutlined />} />
        </Link>
        <Button
          type="text"
          size="small"
          aria-label="toggle theme"
          onClick={toggle}
        >
          {mode === 'light' ? '☾' : '☀'}
        </Button>
        <Button
          type="text"
          size="small"
          aria-label="switch language"
          onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
        >
          {t('lang.switch')}
        </Button>
        {session ? (
          <>
            {canEnterDesk && (
              <Link to="/write">
                <Button type="link" size="small">{t('nav.write')}</Button>
              </Link>
            )}
            {!isViewer && (
              <Link to="/account">
                <Button type="link" size="small">{t('nav.account')}</Button>
              </Link>
            )}
            <Text type="secondary" className="!hidden sm:!inline">
              {session.user.email}
            </Text>
            <Button
              type="text"
              icon={<LogoutOutlined />}
              onClick={() => void signOutAndClear()}
            >
              {t('nav.logout')}
            </Button>
          </>
        ) : (
          <Link to="/login">
            <Button type="primary" size="small">
              {t('nav.login')}
            </Button>
          </Link>
        )}
      </Space>

      {/* 移动端抽屉导航 */}
      <Drawer
        title={t('site.name')}
        placement="left"
        open={menuOpen}
        onClose={closeMenu}
        width={260}
        className="sm:!hidden"
      >
        <nav className="flex flex-col gap-1">
          {NAV_ITEMS.map((item) => (
            <Link key={item.to} to={item.to} onClick={closeMenu}
              className={`rounded-lg px-3 py-2.5 text-base no-underline hover:bg-black/5 ${pathname === item.to ? 'bg-[color:var(--brand-soft)] text-[color:var(--brand)]' : 'text-gray-700 dark:!text-gray-200'}`}>
              {t(item.key)}
            </Link>
          ))}
          {canEnterDesk && (
            <Link to="/write" onClick={closeMenu}
              className="rounded-lg px-3 py-2.5 text-base no-underline text-gray-700 hover:bg-black/5 dark:!text-gray-200">
              {t('nav.write')}
            </Link>
          )}
        </nav>
      </Drawer>
    </Header>
  );
}
