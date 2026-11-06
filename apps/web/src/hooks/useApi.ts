import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { CreateSessionRequest } from '@crowdchess/contracts'
import { api, ApiError, type SessionAction } from '../api/client'

export const queryKeys = {
  me: ['me'] as const,
  session: (id: string) => ['session', id] as const,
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
    onSuccess: (user) => client.setQueryData(queryKeys.me, user),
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
  return useMutation({ mutationFn: (input: CreateSessionRequest) => api.createSession(input) })
}

export function useSessionControl(sessionId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (action: SessionAction) => api.controlSession(sessionId, action),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.session(sessionId) }),
  })
}
