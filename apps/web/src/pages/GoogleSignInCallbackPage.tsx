import { useGoogleSignInCallback } from '@/hooks/useApi'
import { OAuthReturn } from './OAuthReturn'

/**
 * Where Google sends the browser after sign-in (`GOOGLE_SIGNIN_REDIRECT_URI`). The API signs the
 * streamer in (and connects their YouTube channel, granted in the same consent), then the streamer
 * lands on their sessions.
 */
export function GoogleSignInCallbackPage() {
  const callback = useGoogleSignInCallback()
  return (
    <OAuthReturn
      callback={callback}
      done="/sessions"
      back={{ to: '/', label: 'Back to the home page' }}
      text={{ pending: 'Signing you in…', declined: 'You are not signed in', failed: 'Could not sign you in', provider: 'Google' }}
    />
  )
}
