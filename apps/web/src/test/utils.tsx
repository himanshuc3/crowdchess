import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, type RenderResult } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'

export interface RecordedCall {
  method: string
  url: string
  body: unknown
}

export type Handler = (call: RecordedCall) => Response | Promise<Response>
/** A handler that ignores the request. Typed to be callable with no argument too, for handlers that pick between answers. */
export const json = (status: number, body: unknown): ((call?: RecordedCall) => Response) => () => new Response(JSON.stringify(body), { status })

/**
 * Stubs `fetch` with a table of `"METHOD /path"` handlers (query strings are ignored when matching
 * unless the exact string is listed). Unknown requests answer 404. Returns the list of calls made.
 */
export function stubApi(routes: Record<string, Handler>): { calls: RecordedCall[]; routes: Record<string, Handler> } {
  const calls: RecordedCall[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call: RecordedCall = { method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(init.body as string) : undefined }
      calls.push(call)
      const handler = routes[`${call.method} ${url}`] ?? routes[`${call.method} ${url.split('?')[0]}`]
      return handler ? handler(call) : new Response(JSON.stringify({ message: 'not found' }), { status: 404 })
    }),
  )
  return { calls, routes }
}

export function renderWithProviders(ui: ReactElement, { path = '/' }: { path?: string } = {}): RenderResult {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

export const USER = { id: '550e8400-e29b-41d4-a716-446655440099', displayName: 'Ada', lichessUsername: null }
/** The same streamer after proving their Lichess account. */
export const VERIFIED_USER = { ...USER, lichessUsername: 'magnus_c' }
export const NEW_SESSION_ID = '550e8400-e29b-41d4-a716-446655440123'

export const BROADCASTS = [
  { id: 'live1', title: 'Chess vs chat', status: 'active', liveChatId: 'chat-1', scheduledStartTime: '2026-11-07T18:00:00Z' },
  { id: 'soon', title: 'Tomorrow’s stream', status: 'upcoming', liveChatId: 'chat-2', scheduledStartTime: '2026-11-08T18:00:00Z' },
  { id: 'nochat', title: 'Chat switched off', status: 'upcoming', liveChatId: null, scheduledStartTime: null },
]
