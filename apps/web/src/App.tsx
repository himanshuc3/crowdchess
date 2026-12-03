import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { Route, Routes } from 'react-router-dom'
import { NbLayout } from './components/NbLayout'
import { DashboardPage } from './pages/DashboardPage'
import { GoogleSignInCallbackPage } from './pages/GoogleSignInCallbackPage'
import { HomePage } from './pages/HomePage'
import { LichessVerifyCallbackPage } from './pages/LichessVerifyCallbackPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { OAuthCallbackPage } from './pages/OAuthCallbackPage'
import { SessionsPage } from './pages/SessionsPage'
import { SetupPage } from './pages/SetupPage'

export function createQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } })
}

/** Providers and routes. The router itself is supplied by `main.tsx` (or by tests). */
export function App({ queryClient }: { queryClient?: QueryClient }) {
  const [client] = useState(() => queryClient ?? createQueryClient())
  return (
    <QueryClientProvider client={client}>
        <Routes>
          <Route index element={<HomePage />} />
          <Route element={<NbLayout />}>
            <Route path="sessions" element={<SessionsPage />} />
            <Route path="setup" element={<SetupPage />} />
            <Route path="oauth/youtube" element={<OAuthCallbackPage />} />
            <Route path="oauth/google" element={<GoogleSignInCallbackPage />} />
            <Route path="oauth/lichess" element={<LichessVerifyCallbackPage />} />
            <Route path="dashboard/:sessionId" element={<DashboardPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
    </QueryClientProvider>
  )
}
