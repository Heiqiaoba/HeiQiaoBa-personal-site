/**
 * 全局应用头部：站名、语言切换与会话操作区。
 * 站名与登录/退出文案走 i18n；已移除演示用的管理端入口。
 */
import { useI18n } from '@/i18n';
import { signOutAndClear, useSession } from '@/lib/auth-client';
import { usePermissions } from '@/lib/permissions';
import { useTheme } from '@/theme';
import { LogoutOutlined } from '@ant-design/icons';
import { Button, Layout, Space, Typography } from 'antd';
import { Link } from 'react-router-dom';

const { Header } = Layout;
const { Title, Text } = Typography;

export function AppHeader() {
  const { data: session } = useSession();
  const { hasAny } = usePermissions();
  const canEnterDesk = hasAny('note:read', 'note:create', 'image:read', 'analytics:read', 'user:read', 'role:read', 'permission:read');
  const { mode, toggle } = useTheme();
  const { t, lang, setLang } = useI18n();
  return (
    <Header className="flex items-center justify-between !border-b !border-black/5 !bg-white/90 !px-6 !shadow-none">
      <div className="flex items-center gap-6">
        <Link to="/" className="flex items-center gap-2">
          <Title level={4} className="!m-0 !font-semibold !tracking-tight">
            {t('site.name')}
          </Title>
        </Link>
        <nav className="hidden items-center gap-1 sm:flex">
          <Link to="/notes" className="rounded px-2 py-1 text-sm text-gray-600 hover:text-[color:var(--brand)] hover:no-underline dark:!text-gray-300">{t('home.notes')}</Link>
          <Link to="/tags" className="rounded px-2 py-1 text-sm text-gray-600 hover:text-[color:var(--brand)] hover:no-underline dark:!text-gray-300">{t('tags.title')}</Link>
          <Link to="/favorites" className="rounded px-2 py-1 text-sm text-gray-600 hover:text-[color:var(--brand)] hover:no-underline dark:!text-gray-300">{t('fav.title')}</Link>
          <Link to="/archives" className="rounded px-2 py-1 text-sm text-gray-600 hover:text-[color:var(--brand)] hover:no-underline dark:!text-gray-300">{t('archive.title')}</Link>
          <Link to="/projects" className="rounded px-2 py-1 text-sm text-gray-600 hover:text-[color:var(--brand)] hover:no-underline dark:!text-gray-300">{t('home.projects')}</Link>
          <Link to="/about" className="rounded px-2 py-1 text-sm text-gray-600 hover:text-[color:var(--brand)] hover:no-underline dark:!text-gray-300">{t('home.about')}</Link>
        </nav>
      </div>
      <Space size="small">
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
            <Link to="/account">
              <Button type="link" size="small">{t('nav.account')}</Button>
            </Link>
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
    </Header>
  );
}
