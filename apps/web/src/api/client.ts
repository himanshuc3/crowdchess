import {
  ConnectYouTubeResponseSchema,
  GoogleSignInResponseSchema,
  LichessVerifyResponseSchema,
  MeResponseSchema,
  CreateSessionResponseSchema,
  GetSessionResponseSchema,
  BotAccountResponseSchema,
  ListBroadcastsResponseSchema,
  ListSessionsResponseSchema,
  YouTubeCallbackResponseSchema,
  YouTubeStatusResponseSchema,
  type CreateSessionRequest,
  type CreateSessionResponse,
  type GetSessionResponse,
} from '@crowdchess/contracts'
import { z } from 'zod'

/** A failed API call, with the HTTP status and whatever message the server gave. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly issues?: { path: string; message: string }[],
  ) {
    super(message)
    this.name = 'ApiError'
  }

  get unauthorized(): boolean {
    return this.status === 401
  }
}

const SessionControlResponseSchema = z.object({
  session: z.object({ id: z.string().uuid(), status: z.string(), mode: z.string() }),
})
export type SessionControlResponse = z.infer<typeof SessionControlResponseSchema>


export type SessionAction = 'start' | 'pause' | 'resume' | 'stop'

export interface ApiClientOptions {
  baseUrl?: string
  fetch?: typeof fetch
}

/**
 * Typed access to the CrowdChess API. Every response is checked against the shared contract schema,
 * so a server that drifts from the contract fails loudly here instead of corrupting the UI later.
 * Requests are same-origin and carry the session cookie.
 */
export function createApiClient({ baseUrl = '', fetch: fetchImpl }: ApiClientOptions = {}) {
  async function request<S extends z.ZodTypeAny>(path: string, schema: S, init: RequestInit = {}): Promise<z.output<S>> {
    const doFetch = fetchImpl ?? fetch
    let res: Response
    try {
      res = await doFetch(`${baseUrl}${path}`, {
        credentials: 'include',
        ...init,
        headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
      })
    } catch (err) {
      throw new ApiError(0, `Could not reach the server: ${(err as Error).message}`)
    }

    const text = await res.text()
    let body: unknown
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = null
    }
    if (!res.ok) {
      const b = (body ?? {}) as { message?: unknown; issues?: { path: string; message: string }[] }
      throw new ApiError(res.status, typeof b.message === 'string' ? b.message : `Request failed (${res.status})`, b.issues)
    }
    const parsed = schema.safeParse(body)
    if (!parsed.success) throw new ApiError(res.status, 'The server sent a response this app does not understand')
    return parsed.data
  }

  const json = (data: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(data) })

  return {
    me: () => request('/api/auth/me', MeResponseSchema).then((r) => r.user),
    /** Development sign-in; the server refuses it in production. */
    devLogin: (displayName: string) =>
      request('/api/auth/dev-login', MeResponseSchema.extend({ token: z.string() }), json({ displayName })).then((r) => r.user),
    /** Starts Google sign-in; returns Google's consent address to send the browser to. */
    googleSignIn: () => request('/api/auth/google', GoogleSignInResponseSchema, { method: 'POST' }).then((r) => r.redirectUrl),
    /** Finishes Google sign-in with the `code` and `state` Google put in the redirect. */
    googleSignInCallback: (code: string, state: string) =>
      request(`/api/auth/google/callback?${new URLSearchParams({ code, state })}`, MeResponseSchema).then((r) => r.user),
    /** Starts proving which Lichess account is the streamer's; returns Lichess's consent address. */
    lichessVerify: () => request('/api/lichess/verify', LichessVerifyResponseSchema, { method: 'POST' }).then((r) => r.redirectUrl),
    /** Finishes it with the `code` and `state` Lichess put in the redirect; returns the updated user. */
    lichessVerifyCallback: (code: string, state: string) =>
      request(`/api/lichess/verify/callback?${new URLSearchParams({ code, state })}`, MeResponseSchema).then((r) => r.user),
    /** Ends the browser session. */
    logout: () => request('/api/auth/logout', z.object({ ok: z.literal(true) }), { method: 'POST' }).then(() => undefined),
    /** The Lichess account to challenge; null when the server has no bot. */
    botAccount: () => request('/api/lichess/bot', BotAccountResponseSchema).then((r) => r.username),
    listSessions: () => request('/api/sessions', ListSessionsResponseSchema).then((r) => r.sessions),
    getSession: (id: string): Promise<GetSessionResponse> => request(`/api/sessions/${id}`, GetSessionResponseSchema),
    createSession: (input: CreateSessionRequest): Promise<CreateSessionResponse> =>
      request('/api/sessions', CreateSessionResponseSchema, json(input)),
    youtubeStatus: () => request('/api/youtube/status', YouTubeStatusResponseSchema),
    /** Starts the Google consent flow; returns where to send the browser. */
    youtubeConnect: () => request('/api/youtube/connect', ConnectYouTubeResponseSchema, { method: 'POST' }),
    /** Finishes the consent flow with the `code` and `state` Google put in the redirect. */
    youtubeCallback: (code: string, state: string) =>
      request(`/api/youtube/callback?${new URLSearchParams({ code, state })}`, YouTubeCallbackResponseSchema),
    youtubeBroadcasts: () => request('/api/youtube/broadcasts', ListBroadcastsResponseSchema).then((r) => r.broadcasts),
    controlSession: (id: string, action: SessionAction): Promise<SessionControlResponse> =>
      request(`/api/sessions/${id}/${action}`, SessionControlResponseSchema, { method: 'POST' }),
  }
}

export type ApiClient = ReturnType<typeof createApiClient>
export const api: ApiClient = createApiClient()
