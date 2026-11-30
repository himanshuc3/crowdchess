import { ApartmentOutlined, MenuFoldOutlined, MenuUnfoldOutlined, PlayCircleOutlined } from '@ant-design/icons'
import { Avatar, Button, Layout, Menu, Space, Typography } from 'antd'
import { useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { DEV_LOGIN_ENABLED, DEV_LOGIN_NAME } from '../auth/dev-login'
import { useDevLogin, useMe } from '../hooks/useApi'
import { readLastSession } from '../hooks/useLastSession'
import { layout } from '../theme/tokens'

const { Header, Sider, Content } = Layout

/**
 * The frame around every page: a rounded white frame on the grey ground, with the brand and navigation
 * in the sidebar and the account in the top bar. On a phone the sidebar slides over the page.
 */
export function AppLayout() {
  const [collapsed, setCollapsed] = useState(false)
  const [overlay, setOverlay] = useState(false) // true below the breakpoint: the sidebar floats over the page
  const location = useLocation()
  const navigate = useNavigate()
  const me = useMe()
  const login = useDevLogin()
  const lastSession = readLastSession()

  const selected = location.pathname.startsWith('/dashboard') ? 'dashboard' : 'setup'
  const go = (path: string) => {
    navigate(path)
    if (overlay) setCollapsed(true)
  }

  return (
    <div className="cc-shell">
      <Layout className="cc-frame">
        <Sider
          className={overlay ? 'cc-sider cc-sider-overlay' : 'cc-sider'}
          width={layout.siderWidth}
          collapsedWidth={layout.siderRail}
          collapsed={collapsed}
          onCollapse={setCollapsed}
          breakpoint="md"
          onBreakpoint={setOverlay}
          trigger={null}
          theme="light"
        >
          <div className="cc-sider-head">
            <Link to="/setup" aria-label="CrowdChess home" className="cc-brand">
              <span className="cc-brand-mark" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </span>
              {!collapsed && <span className="cc-brand-name">CrowdChess</span>}
            </Link>
            {!collapsed && (
              <Button
                type="text"
                className="cc-icon-button"
                aria-label="Collapse navigation"
                icon={<MenuFoldOutlined />}
                onClick={() => setCollapsed(true)}
              />
            )}
          </div>
          {collapsed && !overlay && (
            <Button type="text" className="cc-icon-button cc-expand" aria-label="Expand navigation" icon={<MenuUnfoldOutlined />} onClick={() => setCollapsed(false)} />
          )}
          <Menu
            mode="inline"
            selectedKeys={[selected]}
            style={{ borderInlineEnd: 0 }}
            items={[
              { key: 'setup', icon: <ApartmentOutlined />, label: 'Set up a session', onClick: () => go('/setup') },
              {
                key: 'dashboard',
                icon: <PlayCircleOutlined />,
                label: 'Live dashboard',
                disabled: !lastSession && selected !== 'dashboard',
                onClick: () => lastSession && go(`/dashboard/${lastSession}`),
              },
            ]}
          />
        </Sider>

        <Layout className="cc-main">
          <Header className="cc-topbar">
            {overlay ? (
              <Button type="text" className="cc-icon-button" aria-label="Open navigation" icon={<MenuUnfoldOutlined />} onClick={() => setCollapsed(false)} />
            ) : (
              <Typography.Text type="secondary" className="app-tagline">
                Streamer dashboard
              </Typography.Text>
            )}
            <Space size="middle">
              {me.data ? (
                <Space data-testid="account" size="small">
                  <Avatar size={36} className="cc-avatar" aria-hidden="true">
                    {me.data.displayName.trim().charAt(0).toUpperCase() || '?'}
                  </Avatar>
                  <Typography.Text className="cc-account-name">{me.data.displayName}</Typography.Text>
                </Space>
              ) : (
                DEV_LOGIN_ENABLED && (
                  <Button size="small" loading={login.isPending} onClick={() => login.mutate(DEV_LOGIN_NAME)}>
                    Sign in (development)
                  </Button>
                )
              )}
            </Space>
          </Header>
          <Content className="cc-content">
            <Outlet />
          </Content>
        </Layout>
      </Layout>
    </div>
  )
}
