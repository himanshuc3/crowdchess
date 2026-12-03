import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { json, stubApi, USER } from '../test/utils'
import { GoogleSignInCallbackPage } from './GoogleSignInCallbackPage'

afterEach(() => vi.unstubAllGlobals())

function renderAt(search: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/oauth/google${search}`]}>
          <Routes>
            <Route path="/oauth/google" element={<GoogleSignInCallbackPage />} />
            <Route path="/sessions" element={<h1>Your sessions</h1>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>,
  )
  return client
}

describe('GoogleSignInCallbackPage', () => {
  it('finishes sign-in once, remembers who signed in, and opens the sessions', async () => {
    const { calls } = stubApi({ 'GET /api/auth/google/callback': json(200, { user: USER }) })
    const client = renderAt('?code=4%2F0abc&state=st-1')
    expect(screen.getByText('Signing you in…')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Your sessions' })).toBeInTheDocument()
    expect(calls).toHaveLength(1) // once, even under StrictMode: the state is single-use
    const params = new URLSearchParams(calls[0].url.split('?')[1])
    expect(params.get('code')).toBe('4/0abc')
    expect(params.get('state')).toBe('st-1')
    expect(client.getQueryData(['me'])).toEqual(USER)
  })

  it('explains a cancelled sign-in, without calling the API', async () => {
    const { calls } = stubApi({})
    renderAt('?error=access_denied&state=s')
    expect(await screen.findByText('You are not signed in')).toBeInTheDocument()
    expect(screen.getByText('You chose not to give access.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to the home page' })).toHaveAttribute('href', '/')
    expect(calls).toHaveLength(0)
  })

  it('does nothing with an incomplete address', async () => {
    const { calls } = stubApi({})
    renderAt('?code=only')
    expect(await screen.findByText('This address is incomplete')).toBeInTheDocument()
    expect(calls).toHaveLength(0)
  })

  it('shows the API’s reason when sign-in is refused', async () => {
    stubApi({ 'GET /api/auth/google/callback': json(400, { message: 'This sign-in was not started in this browser; please sign in again' }) })
    renderAt('?code=c&state=s')
    expect(await screen.findByText('Could not sign you in')).toBeInTheDocument()
    expect(screen.getByText(/not started in this browser/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Try again' })).toHaveAttribute('href', '/')
  })
})
