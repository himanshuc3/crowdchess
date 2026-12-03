import { useEffect, useRef } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import type { UseMutationResult } from '@tanstack/react-query'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Google's sign-in and consent pages. The app only ever sends the browser there for Google. */
export const GOOGLE_ORIGIN = 'https://accounts.google.com'
/** Lichess's consent page. The app only ever sends the browser there for Lichess. */
export const LICHESS_ORIGIN = 'https://lichess.org'

export interface OAuthReturnText {
  /** Shown while the API finishes the exchange. */
  pending: string
  /** Title when the user declined or the provider reported a problem. */
  declined: string
  /** Title when the API refused the exchange. */
  failed: string
  /** Who is meant to send the browser here, for the "incomplete address" message. */
  provider: string
}

interface OAuthReturnProps {
  callback: UseMutationResult<unknown, Error, { code: string; state: string }>
  text: OAuthReturnText
  /** Where to go once it worked. */
  done: string
  /** Where the "back" and "try again" links go. */
  back: { to: string; label: string }
}

function Problem({ title, children, to, action }: { title: string; children: string; to: string; action: string }) {
  return (
    <div className="mx-auto mt-8 grid max-w-xl gap-5">
      <Alert variant="warning">
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{children}</AlertDescription>
      </Alert>
      <Link to={to} className={cn(buttonVariants({ size: 'lg' }), 'w-fit font-semibold')}>
        {action}
      </Link>
    </div>
  )
}

/**
 * The page an OAuth provider redirects back to. It hands the one-time `code` and `state` to the API
 * exactly once (the state is single-use, and React may run effects twice), then moves on.
 */
export function OAuthReturn({ callback, text, done, back }: OAuthReturnProps) {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const started = useRef(false)
  const code = params.get('code')
  const state = params.get('state')
  const denied = params.get('error') // e.g. access_denied when the user cancels

  useEffect(() => {
    if (started.current || denied || !code || !state) return
    started.current = true
    callback.mutate({ code, state }, { onSuccess: () => navigate(done, { replace: true }) })
  }, [code, state, denied, callback, navigate, done])

  if (denied) {
    return (
      <Problem title={text.declined} to={back.to} action={back.label}>
        {denied === 'access_denied' ? 'You chose not to give access.' : `${text.provider} reported a problem.`}
      </Problem>
    )
  }
  if (!code || !state) {
    return (
      <Problem title="This address is incomplete" to={back.to} action={back.label}>
        {`It should only be opened by ${text.provider} after you approve access.`}
      </Problem>
    )
  }
  if (callback.isError) {
    return (
      <Problem title={text.failed} to={back.to} action="Try again">
        {callback.error.message}
      </Problem>
    )
  }
  return (
    <div role="status" className="mx-auto mt-16 grid max-w-sm justify-items-center gap-4 text-center">
      <div aria-hidden="true" className="size-10 animate-spin rounded-full border-4 border-track border-t-main motion-reduce:animate-none" />
      <p className="text-muted-foreground">{text.pending}</p>
    </div>
  )
}
