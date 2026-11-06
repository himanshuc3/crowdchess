import { CheckCircleFilled } from '@ant-design/icons'
import { Alert, Button, Space, Spin, Typography } from 'antd'
import { ApiError } from '../api/client'
import { useYoutubeConnect, useYoutubeStatus } from '../hooks/useApi'

const GOOGLE_ORIGIN = 'https://accounts.google.com'

export interface YouTubeConnectProps {
  /** Sends the browser to Google. Replaced in tests. */
  onRedirect?: (url: string) => void
  onContinue: () => void
  /** Carry on without a YouTube channel (no audience chat). */
  onSkip: () => void
}

/** Step 1: link the streamer's YouTube channel, or carry on without one. */
export function YouTubeConnect({ onRedirect = (url) => window.location.assign(url), onContinue, onSkip }: YouTubeConnectProps) {
  const status = useYoutubeStatus()
  const connect = useYoutubeConnect()

  const start = () =>
    connect.mutate(undefined, {
      onSuccess: ({ redirectUrl }) => {
        // The server picks where we go; only ever go to Google.
        if (new URL(redirectUrl).origin === GOOGLE_ORIGIN) onRedirect(redirectUrl)
      },
    })
  const sentSomewhereElse = connect.isSuccess && new URL(connect.data.redirectUrl).origin !== GOOGLE_ORIGIN

  if (status.isPending) return <Spin tip="Checking your YouTube connection…" style={{ display: 'block', padding: 24 }}><div /></Spin>

  if (status.isError) {
    return (
      <Alert
        type="error"
        showIcon
        message="Could not check your YouTube connection"
        description={status.error.message}
        action={<Button onClick={() => status.refetch()}>Try again</Button>}
      />
    )
  }

  const { connected, channelId, channelTitle } = status.data
  const notConfigured = connect.error instanceof ApiError && connect.error.status === 503

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {connected ? (
        <Alert
          type="success"
          showIcon
          icon={<CheckCircleFilled />}
          message={
            <span data-testid="channel">
              Connected to <strong>{channelTitle ?? channelId}</strong>
            </span>
          }
          description={channelTitle && channelId ? <Typography.Text type="secondary">Channel {channelId}</Typography.Text> : undefined}
        />
      ) : (
        <Typography.Paragraph style={{ marginBottom: 0 }}>
          Connect your YouTube channel so CrowdChess can read the chat of your live broadcast. It only asks to view your account; it never posts.
        </Typography.Paragraph>
      )}

      {notConfigured && (
        <Alert type="warning" showIcon message="YouTube is not set up on this server" description="You can still continue without YouTube chat, but viewers will not be able to take part." />
      )}
      {connect.isError && !notConfigured && <Alert type="error" showIcon message="Could not start the connection" description={connect.error.message} />}
      {sentSomewhereElse && <Alert type="error" showIcon message="Refused to open an unexpected address" description="The server asked to send you somewhere other than Google, so nothing was opened." />}

      <Space wrap>
        {connected ? (
          <>
            <Button type="primary" onClick={onContinue}>
              Continue
            </Button>
            <Button onClick={start} loading={connect.isPending}>
              Use a different account
            </Button>
          </>
        ) : (
          <>
            <Button type="primary" onClick={start} loading={connect.isPending}>
              Connect YouTube
            </Button>
            <Button type="link" onClick={onSkip}>
              Continue without YouTube chat
            </Button>
          </>
        )}
      </Space>
    </Space>
  )
}
