import { QueryClient } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { USER_ID } from '../test/fakes'

const flags = vi.hoisted(() => ({ devLogin: true }))
vi.mock('@/auth/dev-login', () => ({
  get DEV_LOGIN_ENABLED() {
    return flags.devLogin
  },
  DEV_LOGIN_NAME: 'Streamer',
}))

const USER = { id: USER_ID, displayName: 'Ada', lichessUsername: null }
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status })

let routes: Record<string, () => Response>
const calls: string[] = []

function renderHome() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <MemoryRouter initialEntries={['/']}>
      <App queryClient={queryClient} />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  flags.devLogin = true
  window.localStorage.clear()
  calls.length = 0
  routes = {
    'GET /api/auth/me': json(401, { message: 'not signed in' }),
    'POST /api/auth/dev-login': json(200, { user: USER, token: 't' }),
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${url}`
      calls.push(key)
      const handler = routes[key]
      return handler ? handler() : new Response(JSON.stringify({ message: 'not found' }), { status: 404 })
    }),
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('home page', () => {
  it('says what CrowdChess does and how to start', async () => {
    renderHome()
    expect(await screen.findByRole('heading', { level: 1, name: 'Let your chat make the moves.' })).toBeInTheDocument()
    expect(screen.getByText('For YouTube streamers')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    const steps = screen.getByRole('region', { name: 'How it works' })
    expect(steps).toHaveTextContent('Sign in with Google')
    expect(steps).toHaveTextContent('Connect your stream')
    expect(steps).toHaveTextContent('Set the rules, start playing')
  })

  it('signs in and lands on your sessions (development sign-in)', async () => {
    routes['GET /api/sessions'] = json(200, { sessions: [] })
    renderHome()
    await userEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Your sessions' })).toBeInTheDocument()
    expect(calls).toContain('POST /api/auth/dev-login')
  })

  it('opens the setup flow straight away when already signed in', async () => {
    routes['GET /api/auth/me'] = json(200, { user: USER })
    renderHome()
    await userEvent.click(await screen.findByRole('button', { name: 'Start a session' }))
    expect(await screen.findByRole('heading', { name: 'Start a new session' })).toBeInTheDocument()
    expect(calls).not.toContain('POST /api/auth/dev-login')
    expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument()
  })

  it('offers your sessions in the header when signed in', async () => {
    routes['GET /api/auth/me'] = json(200, { user: USER })
    routes['GET /api/sessions'] = json(200, { sessions: [] })
    renderHome()
    await userEvent.click(await screen.findByRole('button', { name: 'Your sessions' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Your sessions' })).toBeInTheDocument()
  })

  it('says so when sign-in is not available, instead of doing nothing', async () => {
    flags.devLogin = false
    renderHome()
    await userEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Google sign-in is not available on this server yet.')
    expect(calls).not.toContain('POST /api/auth/dev-login')
  })
})
