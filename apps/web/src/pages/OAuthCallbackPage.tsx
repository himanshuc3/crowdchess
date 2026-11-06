import { Alert, Button, Result, Spin } from 'antd'
import { useEffect, useRef } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useYoutubeCallback } from '../hooks/useApi'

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
    callback.mutate(
      { code, state },
      { onSuccess: () => navigate('/setup', { replace: true }) },
    )
  }, [code, state, denied, callback, navigate])

  if (denied) {
    return (
      <Result
        status="warning"
        title="YouTube was not connected"
        subTitle={denied === 'access_denied' ? 'You chose not to give access.' : 'Google reported a problem.'}
        extra={<Link to="/setup"><Button type="primary">Back to setup</Button></Link>}
      />
    )
  }
  if (!code || !state) {
    return (
      <Result
        status="error"
        title="This address is incomplete"
        subTitle="It should only be opened by Google after you approve access."
        extra={<Link to="/setup"><Button type="primary">Back to setup</Button></Link>}
      />
    )
  }
  if (callback.isError) {
    return (
      <Result
        status="error"
        title="Could not connect YouTube"
        subTitle={callback.error.message}
        extra={<Link to="/setup"><Button type="primary">Try again</Button></Link>}
      />
    )
  }
  return (
    <div style={{ padding: 48, textAlign: 'center' }}>
      <Spin size="large" />
      <Alert style={{ maxWidth: 360, margin: '24px auto 0' }} type="info" message="Finishing your YouTube connection…" />
    </div>
  )
}
