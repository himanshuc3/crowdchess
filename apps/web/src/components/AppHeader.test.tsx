import { QueryClient } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { USER_ID } from '../test/fakes'

const calls: string[] = []
let signedOut: boolean

beforeEach(() => {
  calls.length = 0
  signedOut = false
  window.localStorage.clear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${url}`
      calls.push(key)
      if (key === 'GET /api/auth/me') {
        return signedOut ? new Response(JSON.stringify({ message: 'no' }), { status: 401 }) : new Response(JSON.stringify({ user: { id: USER_ID, displayName: 'Ada', lichessUsername: null } }), { status: 200 })
      }
      if (key === 'POST /api/auth/logout') {
        signedOut = true
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      return new Response(JSON.stringify({ message: 'not found' }), { status: 404 })
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

function renderAt(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App queryClient={queryClient} />
    </MemoryRouter>,
  )
}

describe('the signed-in header', () => {
  it('shows who is signed in', async () => {
    renderAt('/dashboard/550e8400-e29b-41d4-a716-446655440000')
    expect(await screen.findByTestId('account')).toHaveTextContent('Ada')
  })

  it('signs out, then returns to the home page where signing in is offered again', async () => {
    renderAt('/dashboard/550e8400-e29b-41d4-a716-446655440000')
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Let your chat make the moves.' })).toBeInTheDocument()
    expect(calls).toContain('POST /api/auth/logout')
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Continue with Google' })[0]).toBeInTheDocument())
    expect(screen.queryByTestId('account')).not.toBeInTheDocument()
  })

  it('ends the header with a link to the repository on GitHub, and credits Kiro and the author in the footer', async () => {
    renderAt('/dashboard/550e8400-e29b-41d4-a716-446655440000')
    const header = await screen.findByRole('banner')
    await within(header).findByRole('button', { name: 'Sign out' })
    const github = within(header).getByRole('link', { name: 'CrowdChess on GitHub' })
    expect(github).toHaveAttribute('href', 'https://github.com/himanshuc3/crowdchess')
    expect(github).toHaveAttribute('target', '_blank')
    expect(github.textContent).toBe('') // the mark alone
    expect(within(header).getAllByRole('link').at(-1)).toBe(github) // the rightmost item
    const footer = screen.getByRole('contentinfo')
    expect(footer).toHaveTextContent(/Made with\s*by Himanshu/)
    expect(within(footer).getByRole('img', { name: 'Kiro' })).toBeInTheDocument()
    expect(within(footer).getByRole('link', { name: 'Himanshu' })).toHaveAttribute('href', 'https://himanshusb.in')
  })

  it('links the brand to the home page', async () => {
    renderAt('/dashboard/550e8400-e29b-41d4-a716-446655440000')
    expect(await screen.findByRole('link', { name: 'CrowdChess home' })).toHaveAttribute('href', '/')
  })
})
