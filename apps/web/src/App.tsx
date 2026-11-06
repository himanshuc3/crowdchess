import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ConfigProvider } from 'antd'
import { useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AppLayout } from './components/AppLayout'
import { DashboardPage } from './pages/DashboardPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { OAuthCallbackPage } from './pages/OAuthCallbackPage'
import { SetupPage } from './pages/SetupPage'
import { appTheme } from './theme/theme'

export function createQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } })
}

/** Providers and routes. The router itself is supplied by `main.tsx` (or by tests). */
export function App({ queryClient }: { queryClient?: QueryClient }) {
  const [client] = useState(() => queryClient ?? createQueryClient())
  return (
    <ConfigProvider theme={appTheme}>
      <QueryClientProvider client={client}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route index element={<Navigate to="/setup" replace />} />
            <Route path="setup" element={<SetupPage />} />
            <Route path="oauth/youtube" element={<OAuthCallbackPage />} />
            <Route path="dashboard/:sessionId" element={<DashboardPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </QueryClientProvider>
    </ConfigProvider>
  )
}
