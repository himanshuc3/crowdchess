import { useYoutubeCallback } from '@/hooks/useApi'
import { OAuthReturn } from './OAuthReturn'

/**
 * Where Google sends the browser after the YouTube consent (`YOUTUBE_REDIRECT_URI`), used to connect
 * a channel again (for example after access was revoked). The API finishes the connection, then the
 * streamer is back on the setup page.
 */
export function OAuthCallbackPage() {
  const callback = useYoutubeCallback()
  return (
    <OAuthReturn
      callback={callback}
      done="/setup"
      back={{ to: '/setup', label: 'Back to setup' }}
      text={{ pending: 'Finishing your YouTube connection…', declined: 'YouTube was not connected', failed: 'Could not connect YouTube', provider: 'Google' }}
    />
  )
}
