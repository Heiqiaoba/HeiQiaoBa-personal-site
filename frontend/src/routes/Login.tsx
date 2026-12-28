import { api } from '@/api/client';
/**
 * 登录页（公开路由）。
 * 公开注册已关闭：使用 lib/auth-client 的 signIn 完成邮件密码认证；
 * 账号由管理员通过 pnpm create-admin / create-viewer 手工创建。
 * 登录成功后跳转到 location.state.from，没有来源时回首页。所有文案走 i18n。
 * 若后端配置了公开只读体验账号（DEMO_EMAIL/DEMO_PASSWORD），在卡片上展示并提供一键填入。
 */
import { useI18n } from '@/i18n';
import { signIn } from '@/lib/auth-client';
import { Alert, Button, Card, Form, Input, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

const { Title, Paragraph, Text } = Typography;

type DemoAccount = { email: string; password: string };

export function Login() {
  const { t } = useI18n();
  const [error, setError] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [demo, setDemo] = useState<DemoAccount | null>(null);
  const [form] = Form.useForm<{ email: string; password: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  // 公开体验账号由后端运行时下发；未配置时静默隐藏（不影响登录）
  useEffect(() => {
    api
      .get<{ demo: DemoAccount | null }>('/public-config')
      .then((res) => setDemo(res.demo))
      .catch(() => {});
  }, []);

  const fillDemo = () => {
    if (!demo) return;
    form.setFieldsValue({ email: demo.email, password: demo.password });
    setError('');
  };

  const onFinish = async (values: { email: string; password: string }) => {
    setError('');
    setLoading(true);
    try {
      const result = await signIn.email({ email: values.email, password: values.password });
      if (result.error) {
        setError(result.error.message ?? '操作失败');
        return;
      }
      navigate(from, { replace: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ display: 'grid', placeItems: 'center', minHeight: '75vh', padding: 24 }}>
      <Card style={{ width: '100%', maxWidth: 420 }}>
        <Title level={3}>{t('login.title')}</Title>
        <Paragraph type="secondary">{t('login.subtitle')}</Paragraph>
        {demo && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            message={t('login.demo.title')}
            description={
              <div>
                <div>{t('login.demo.desc')}</div>
                <div className="mt-1">
                  <Text code copyable>
                    {demo.email}
                  </Text>{' '}
                  /{' '}
                  <Text code copyable>
                    {demo.password}
                  </Text>
                </div>
                <Button type="link" size="small" className="!px-0" onClick={fillDemo}>
                  {t('login.demo.fill')}
                </Button>
              </div>
            }
          />
        )}
        {error && <Alert type="error" message={error} showIcon style={{ marginBottom: 16 }} />}
        <Form form={form} layout="vertical" onFinish={onFinish} requiredMark={false}>
          <Form.Item
            label={t('login.email')}
            name="email"
            rules={[{ required: true, type: 'email' }]}
          >
            <Input placeholder="you@example.com" autoComplete="email" />
          </Form.Item>
          <Form.Item
            label={t('login.password')}
            name="password"
            rules={[{ required: true, min: 8, message: t('login.passwordRule') }]}
          >
            <Input.Password
              placeholder={t('login.passwordPlaceholder')}
              autoComplete="current-password"
            />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={loading}>
            {t('login.submit')}
          </Button>
        </Form>
        <Paragraph type="secondary" style={{ marginTop: 16, marginBottom: 0, textAlign: 'center' }}>
          {t('login.noSignup')}
        </Paragraph>
      </Card>
    </div>
  );
}
