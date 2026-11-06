import { screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { StrictMode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { json, stubApi } from '../test/utils'
import { OAuthCallbackPage } from './OAuthCallbackPage'

afterEach(() => vi.unstubAllGlobals())

function renderAt(search: string, { strict = false } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const tree = (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/oauth/youtube${search}`]}>
        <Routes>
          <Route path="/oauth/youtube" element={<OAuthCallbackPage />} />
          <Route path="/setup" element={<h1>Setup page</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree)
}

describe('OAuthCallbackPage', () => {
  it('hands the code and state to the API once, then returns to setup', async () => {
    const { calls } = stubApi({ 'GET /api/youtube/callback': json(200, { success: true, channelId: 'UCabc' }) })
    renderAt('?code=4%2F0abc&state=st-123')
    expect(screen.getByText('Finishing your YouTube connection…')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Setup page' })).toBeInTheDocument()
    expect(calls).toHaveLength(1)
    const params = new URLSearchParams(calls[0].url.split('?')[1])
    expect(params.get('code')).toBe('4/0abc') // encoded on the way, decoded here
    expect(params.get('state')).toBe('st-123')
  })

  it('calls the API only once even when React runs effects twice (the state is single-use)', async () => {
    const { calls } = stubApi({ 'GET /api/youtube/callback': json(200, { success: true, channelId: 'UCabc' }) })
    renderAt('?code=c&state=s', { strict: true })
    expect(await screen.findByRole('heading', { name: 'Setup page' })).toBeInTheDocument()
    expect(calls).toHaveLength(1)
  })

  it('explains when the user declined, without calling the API', async () => {
    const { calls } = stubApi({})
    renderAt('?error=access_denied&state=s')
    expect(await screen.findByText('YouTube was not connected')).toBeInTheDocument()
    expect(screen.getByText('You chose not to give access.')).toBeInTheDocument()
    expect(calls).toHaveLength(0)
    expect(screen.getByRole('link', { name: /back to setup/i })).toHaveAttribute('href', '/setup')
  })

  it('treats another Google error as a problem on Google’s side', async () => {
    stubApi({})
    renderAt('?error=server_error')
    expect(await screen.findByText('Google reported a problem.')).toBeInTheDocument()
  })

  it('does nothing with an address that is missing its parameters', async () => {
    const { calls } = stubApi({})
    renderAt('')
    expect(await screen.findByText('This address is incomplete')).toBeInTheDocument()
    renderAt('?code=only-code')
    expect(calls).toHaveLength(0)
  })

  it('shows the API’s reason when the exchange is refused (e.g. an expired or reused state)', async () => {
    stubApi({ 'GET /api/youtube/callback': json(400, { message: 'Invalid or expired OAuth state' }) })
    renderAt('?code=c&state=old')
    expect(await screen.findByText('Could not connect YouTube')).toBeInTheDocument()
    expect(screen.getByText('Invalid or expired OAuth state')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /try again/i })).toHaveAttribute('href', '/setup')
  })
})
