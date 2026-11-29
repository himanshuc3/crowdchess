import { ApartmentOutlined, PlayCircleOutlined, UserOutlined } from '@ant-design/icons'
import { Button, Layout, Menu, Space, Typography } from 'antd'
import { useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useDevLogin, useMe } from '../hooks/useApi'
import { readLastSession } from '../hooks/useLastSession'
import { ThemeToggle } from './ThemeToggle'

const { Header, Sider, Content } = Layout

/** The frame around every page: brand and account in the header, navigation at the side. */
export function AppLayout() {
  const [collapsed, setCollapsed] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const me = useMe()
  const login = useDevLogin()
  const lastSession = readLastSession()

  const selected = location.pathname.startsWith('/dashboard') ? 'dashboard' : 'setup'

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Header className="cc-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Link to="/setup" aria-label="CrowdChess home" className="cc-brand">
          <span className="cc-brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          <span className="cc-brand-name">CrowdChess</span>
          <Typography.Text type="secondary" className="app-tagline">
            Streamer dashboard
          </Typography.Text>
        </Link>
        <Space size="middle">
          <ThemeToggle />
          {me.data ? (
            <Space data-testid="account">
              <UserOutlined />
              <Typography.Text className="cc-account-name">{me.data.displayName}</Typography.Text>
            </Space>
          ) : (
            // Real streamer sign-in is not built yet. The button shows in `vite dev`, and in a build made
            // with VITE_DEV_LOGIN=true (the Docker image); the API only honours it outside production.
            (import.meta.env.DEV || import.meta.env.VITE_DEV_LOGIN === 'true') && (
              <Button size="small" loading={login.isPending} onClick={() => login.mutate('Streamer')}>
                Sign in (development)
              </Button>
            )
          )}
        </Space>
      </Header>
      <Layout>
        <Sider
          collapsible
          collapsed={collapsed}
          onCollapse={setCollapsed}
          breakpoint="md"
          collapsedWidth={0}
          width={220}
          theme="light"
          className="cc-sider"
        >
          <Menu
            mode="inline"
            selectedKeys={[selected]}
            style={{ borderInlineEnd: 0, padding: 8 }}
            items={[
              { key: 'setup', icon: <ApartmentOutlined />, label: 'Set up a session', onClick: () => navigate('/setup') },
              {
                key: 'dashboard',
                icon: <PlayCircleOutlined />,
                label: 'Live dashboard',
                disabled: !lastSession && selected !== 'dashboard',
                onClick: () => lastSession && navigate(`/dashboard/${lastSession}`),
              },
            ]}
          />
        </Sider>
        <Content className="cc-content">
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  )
}
