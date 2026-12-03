import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { CreateSessionRequest } from '@crowdchess/contracts'
import { api, ApiError, type SessionAction } from '../api/client'

export const queryKeys = {
  me: ['me'] as const,
  sessions: ['sessions'] as const,
  bot: ['lichess', 'bot'] as const,
  session: (id: string) => ['session', id] as const,
  youtubeStatus: ['youtube', 'status'] as const,
  broadcasts: ['youtube', 'broadcasts'] as const,
}

/** The signed-in streamer, or null when nobody is signed in (a 401 is an answer, not an error). */
export function useMe() {
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: async () => {
      try {
        return await api.me()
      } catch (err) {
        if (err instanceof ApiError && err.unauthorized) return null
        throw err
      }
    },
    staleTime: 60_000,
    retry: false,
  })
}

export function useDevLogin() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (displayName: string) => api.devLogin(displayName),
    onSuccess: (user) => {
      client.setQueryData(queryKeys.me, user)
      // Everything that failed while signed out (the YouTube status, a session) can be asked again now.
      void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
    },
  })
}

/** Starts Google sign-in: asks the API for Google's consent address. The caller sends the browser there. */
export function useGoogleSignIn() {
  return useMutation({ mutationFn: () => api.googleSignIn() })
}

/** Finishes Google sign-in (on the page Google returns to). */
export function useGoogleSignInCallback() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ code, state }: { code: string; state: string }) => api.googleSignInCallback(code, state),
    onSuccess: (user) => {
      client.setQueryData(queryKeys.me, user)
      void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
    },
  })
}

/** Starts Lichess verification: asks the API for Lichess's consent address. The caller sends the browser there. */
export function useLichessVerify() {
  return useMutation({ mutationFn: () => api.lichessVerify() })
}

/** Finishes Lichess verification (on the page Lichess returns to); the user now has `lichessUsername`. */
export function useLichessVerifyCallback() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ code, state }: { code: string; state: string }) => api.lichessVerifyCallback(code, state),
    onSuccess: (user) => client.setQueryData(queryKeys.me, user),
  })
}

/** Signs out, and forgets everything that belonged to the signed-in streamer. */
export function useLogout() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.logout(),
    onSuccess: () => {
      client.setQueryData(queryKeys.me, null)
      client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
    },
  })
}

/** A session with its game and current round. Live updates arrive through the WebSocket instead of polling. */
export function useSession(sessionId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.session(sessionId ?? ''),
    queryFn: () => api.getSession(sessionId!),
    enabled: Boolean(sessionId),
    retry: (count, err) => !(err instanceof ApiError && [401, 404].includes(err.status)) && count < 2,
  })
}

export function useCreateSession() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: CreateSessionRequest) => api.createSession(input),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.sessions }),
  })
}

/** The signed-in streamer's sessions, newest first. */
export function useSessions() {
  return useQuery({ queryKey: queryKeys.sessions, queryFn: () => api.listSessions(), retry: false })
}

/** Start, pause, resume or stop a session. The id is given per call, so it can be used right after creating one. */
export function useSessionControl() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: SessionAction }) => api.controlSession(id, action),
    onSettled: (_data, _error, { id }) => Promise.all([client.invalidateQueries({ queryKey: queryKeys.session(id) }), client.invalidateQueries({ queryKey: queryKeys.sessions })]),
  })
}

/** The bot's Lichess username, so the streamer can challenge it. Only asked for while it is needed. */
export function useBotAccount(enabled: boolean) {
  return useQuery({ queryKey: queryKeys.bot, queryFn: () => api.botAccount(), enabled, retry: false, staleTime: 5 * 60_000 })
}

/** Whether a YouTube channel is connected. */
export function useYoutubeStatus() {
  return useQuery({ queryKey: queryKeys.youtubeStatus, queryFn: () => api.youtubeStatus(), retry: false })
}

/** The streamer's live and upcoming broadcasts. Only fetched once a channel is connected. */
export function useBroadcasts(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.broadcasts,
    queryFn: () => api.youtubeBroadcasts(),
    enabled,
    retry: false,
    staleTime: 0,
  })
}

export function useYoutubeConnect() {
  return useMutation({ mutationFn: () => api.youtubeConnect() })
}

/** Finishing the connection with the code and state from Google's redirect. */
export function useYoutubeCallback() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ code, state }: { code: string; state: string }) => api.youtubeCallback(code, state),
    onSuccess: () => client.invalidateQueries({ queryKey: ['youtube'] }),
  })
}
