import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { json, stubApi, VERIFIED_USER } from '../test/utils'
import { LichessVerifyCallbackPage } from './LichessVerifyCallbackPage'

afterEach(() => vi.unstubAllGlobals())

function renderAt(search: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/oauth/lichess${search}`]}>
          <Routes>
            <Route path="/oauth/lichess" element={<LichessVerifyCallbackPage />} />
            <Route path="/setup" element={<h1>Setup page</h1>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>,
  )
  return client
}

describe('LichessVerifyCallbackPage', () => {
  it('finishes verification once, remembers the account, and returns to setup', async () => {
    const { calls } = stubApi({ 'GET /api/lichess/verify/callback': json(200, { user: VERIFIED_USER }) })
    const client = renderAt('?code=liu_1&state=st')
    expect(screen.getByText('Checking your Lichess account…')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Setup page' })).toBeInTheDocument()
    expect(calls).toHaveLength(1)
    expect(client.getQueryData(['me'])).toEqual(VERIFIED_USER)
  })

  it('explains a cancelled verification without calling the API', async () => {
    const { calls } = stubApi({})
    renderAt('?error=access_denied&state=s')
    expect(await screen.findByText('Your Lichess account was not verified')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to setup' })).toHaveAttribute('href', '/setup')
    expect(calls).toHaveLength(0)
  })

  it('shows the API’s reason when verification is refused', async () => {
    stubApi({ 'GET /api/lichess/verify/callback': json(400, { message: 'That is the CrowdChess bot’s account. Sign in to Lichess with your own account.' }) })
    renderAt('?code=c&state=s')
    expect(await screen.findByText('Could not verify your Lichess account')).toBeInTheDocument()
    expect(screen.getByText(/bot’s account/)).toBeInTheDocument()
  })
})
