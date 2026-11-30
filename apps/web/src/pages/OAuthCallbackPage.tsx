import { useEffect, useRef } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { buttonVariants } from '@/components/ui/button'
import { useYoutubeCallback } from '@/hooks/useApi'
import { cn } from '@/lib/utils'

function Problem({ title, children, action }: { title: string; children: string; action: string }) {
  return (
    <div className="mx-auto mt-8 grid max-w-xl gap-5">
      <Alert variant="warning">
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{children}</AlertDescription>
      </Alert>
      <Link to="/setup" className={cn(buttonVariants({ size: 'lg' }), 'w-fit font-semibold')}>
        {action}
      </Link>
    </div>
  )
}

/**
 * Where Google sends the browser after consent (`YOUTUBE_REDIRECT_URI`). It hands the one-time `code`
 * and `state` to the API, which finishes the connection, then returns to the setup page.
 */
export function OAuthCallbackPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const callback = useYoutubeCallback()
  const started = useRef(false)

  const code = params.get('code')
  const state = params.get('state')
  const denied = params.get('error') // e.g. access_denied when the user cancels

  useEffect(() => {
    // The state is single-use, so the exchange must happen exactly once.
    if (started.current || denied || !code || !state) return
    started.current = true
    callback.mutate({ code, state }, { onSuccess: () => navigate('/setup', { replace: true }) })
  }, [code, state, denied, callback, navigate])

  if (denied) {
    return (
      <Problem title="YouTube was not connected" action="Back to setup">
        {denied === 'access_denied' ? 'You chose not to give access.' : 'Google reported a problem.'}
      </Problem>
    )
  }
  if (!code || !state) {
    return (
      <Problem title="This address is incomplete" action="Back to setup">
        It should only be opened by Google after you approve access.
      </Problem>
    )
  }
  if (callback.isError) {
    return (
      <Problem title="Could not connect YouTube" action="Try again">
        {callback.error.message}
      </Problem>
    )
  }
  return (
    <div role="status" className="mx-auto mt-16 grid max-w-sm justify-items-center gap-4 text-center">
      <div aria-hidden="true" className="size-10 animate-spin rounded-full border-4 border-track border-t-main" />
      <p className="text-muted-foreground">Finishing your YouTube connection…</p>
    </div>
  )
}
