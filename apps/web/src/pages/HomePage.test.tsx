import { QueryClient } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { USER_ID } from '../test/fakes'

const redirect = vi.hoisted(() => ({ to: [] as string[] }))
vi.mock('@/lib/redirect', () => ({ redirectTo: (url: string) => redirect.to.push(url) }))

const USER = { id: USER_ID, displayName: 'Ada', lichessUsername: null }
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status })
const CONSENT = 'https://accounts.google.com/o/oauth2/v2/auth?state=abc'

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

const header = () => screen.getByRole('banner')
const main = () => screen.getByRole('main')

beforeEach(() => {
  redirect.to.length = 0
  window.localStorage.clear()
  calls.length = 0
  routes = {
    'GET /api/auth/me': json(401, { message: 'not signed in' }),
    'POST /api/auth/google': json(200, { redirectUrl: CONSENT }),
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
  it('says what CrowdChess does and offers one way in: Continue with Google, in the header and the page', async () => {
    renderHome()
    expect(await screen.findByRole('heading', { level: 1, name: 'Let your chat make the moves.' })).toBeInTheDocument()
    expect(within(header()).getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument()
    expect(within(main()).getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument()
    // No other sign-in: no plain "Sign in", no development sign-in.
    expect(screen.getAllByRole('button').filter((b) => /sign in/i.test(b.textContent ?? ''))).toHaveLength(0)
    const steps = screen.getByRole('region', { name: 'How it works' })
    expect(steps).toHaveTextContent('Sign in with Google')
    expect(steps).toHaveTextContent('Connect your stream')
  })

  it('ends the header with a link to the repository on GitHub, and credits Kiro and the author in the footer', async () => {
    renderHome()
    await screen.findByRole('heading', { level: 1 })
    const github = within(header()).getByRole('link', { name: 'CrowdChess on GitHub' })
    expect(github).toHaveAttribute('href', 'https://github.com/himanshuc3/crowdchess')
    // After the sign-in button, as the header's last item.
    const signIn = within(header()).getByRole('button', { name: 'Continue with Google' })
    expect(signIn.compareDocumentPosition(github) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(github.nextElementSibling).toBeNull()
    const footer = screen.getByRole('contentinfo')
    expect(footer).toHaveTextContent(/Made with\s*by Himanshu/)
    expect(within(footer).getByRole('img', { name: 'Kiro' })).toBeInTheDocument()
    expect(within(footer).getByRole('link', { name: 'Himanshu' })).toHaveAttribute('href', 'https://himanshusb.in')
  })

  it.each([
    ['the header', header],
    ['the page', main],
  ])('%s sends the browser to Google’s consent page', async (_where, area) => {
    renderHome()
    await screen.findByRole('heading', { level: 1 })
    await userEvent.click(within(area()).getByRole('button', { name: 'Continue with Google' }))
    await waitFor(() => expect(redirect.to).toEqual([CONSENT]))
    expect(calls).toContain('POST /api/auth/google')
    expect(calls.some((c) => c.includes('dev-login'))).toBe(false)
  })

  it('never opens a sign-in address that is not Google’s', async () => {
    routes['POST /api/auth/google'] = json(200, { redirectUrl: 'https://evil.example/login' })
    renderHome()
    await userEvent.click(within(main()).getByRole('button', { name: 'Continue with Google' }))
    expect(await screen.findByRole('status')).toHaveTextContent('not Google’s')
    expect(redirect.to).toEqual([])
  })

  it('says so when Google sign-in is not set up on the server, instead of doing nothing', async () => {
    routes['POST /api/auth/google'] = json(503, { message: 'Google sign-in is not configured on this server' })
    renderHome()
    await userEvent.click(within(header()).getByRole('button', { name: 'Continue with Google' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Google sign-in is not available on this server yet.')
    expect(redirect.to).toEqual([])
  })

  it('when signed in, offers your sessions in the header and a new session on the page', async () => {
    routes['GET /api/auth/me'] = json(200, { user: USER })
    routes['GET /api/sessions'] = json(200, { sessions: [] })
    renderHome()
    expect(await within(header()).findByRole('button', { name: 'Your sessions' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument()
    await userEvent.click(within(main()).getByRole('button', { name: 'Start a session' }))
    expect(await screen.findByRole('heading', { name: 'Start a new session' })).toBeInTheDocument()
    expect(calls).not.toContain('POST /api/auth/google')
  })
})
