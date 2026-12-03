import { useLichessVerifyCallback } from '@/hooks/useApi'
import { OAuthReturn } from './OAuthReturn'

/**
 * Where Lichess sends the browser after the streamer approves (`LICHESS_REDIRECT_URI`). The API
 * records the Lichess account the streamer proved is theirs, then the streamer is back on setup.
 */
export function LichessVerifyCallbackPage() {
  const callback = useLichessVerifyCallback()
  return (
    <OAuthReturn
      callback={callback}
      done="/setup"
      back={{ to: '/setup', label: 'Back to setup' }}
      text={{ pending: 'Checking your Lichess account…', declined: 'Your Lichess account was not verified', failed: 'Could not verify your Lichess account', provider: 'Lichess' }}
    />
  )
}
