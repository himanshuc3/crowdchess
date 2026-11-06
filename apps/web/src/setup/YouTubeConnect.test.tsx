import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { json, renderWithProviders, stubApi } from '../test/utils'
import { YouTubeConnect } from './YouTubeConnect'

afterEach(() => vi.unstubAllGlobals())

const notConnected = json(200, { connected: false, channelId: null, channelTitle: null })
const connected = json(200, { connected: true, channelId: 'UCabc', channelTitle: 'Ada plays chess' })
const consent = json(200, { redirectUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=xyz', state: 'xyz' })

function setup(routes: Parameters<typeof stubApi>[0], props: Partial<Parameters<typeof YouTubeConnect>[0]> = {}) {
  const onRedirect = vi.fn()
  const onContinue = vi.fn()
  const onSkip = vi.fn()
  stubApi(routes)
  renderWithProviders(<YouTubeConnect onRedirect={onRedirect} onContinue={onContinue} onSkip={onSkip} {...props} />)
  return { onRedirect, onContinue, onSkip }
}

describe('YouTubeConnect', () => {
  it('shows a loading state while it checks the connection', () => {
    setup({ 'GET /api/youtube/status': () => new Promise<Response>(() => {}) })
    expect(screen.getByText('Checking your YouTube connection…')).toBeInTheDocument()
  })

  it('offers to connect when no channel is connected, and says what access it asks for', async () => {
    setup({ 'GET /api/youtube/status': notConnected })
    expect(await screen.findByRole('button', { name: 'Connect YouTube' })).toBeInTheDocument()
    expect(screen.getByText(/never posts/)).toBeInTheDocument()
  })

  it('starts the OAuth flow: asks the server for the consent address and sends the browser to Google', async () => {
    const { onRedirect } = setup({ 'GET /api/youtube/status': notConnected, 'POST /api/youtube/connect': consent })
    await userEvent.click(await screen.findByRole('button', { name: 'Connect YouTube' }))
    await waitFor(() => expect(onRedirect).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/v2/auth?state=xyz'))
  })

  it('refuses to follow a redirect that does not lead to Google', async () => {
    const { onRedirect } = setup({
      'GET /api/youtube/status': notConnected,
      'POST /api/youtube/connect': json(200, { redirectUrl: 'https://evil.example/login', state: 'xyz' }),
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Connect YouTube' }))
    expect(await screen.findByText('Refused to open an unexpected address')).toBeInTheDocument()
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('shows the connected channel by name and lets the streamer continue', async () => {
    const { onContinue } = setup({ 'GET /api/youtube/status': connected })
    expect(await screen.findByTestId('channel')).toHaveTextContent('Connected to Ada plays chess')
    expect(screen.getByText('Channel UCabc')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(onContinue).toHaveBeenCalled()
  })

  it('falls back to the channel id when YouTube would not give the name', async () => {
    setup({ 'GET /api/youtube/status': json(200, { connected: true, channelId: 'UCabc', channelTitle: null }) })
    expect(await screen.findByTestId('channel')).toHaveTextContent('Connected to UCabc')
  })

  it('lets a connected streamer switch to a different account', async () => {
    const { onRedirect } = setup({ 'GET /api/youtube/status': connected, 'POST /api/youtube/connect': consent })
    await userEvent.click(await screen.findByRole('button', { name: 'Use a different account' }))
    await waitFor(() => expect(onRedirect).toHaveBeenCalled())
  })

  it('lets the streamer carry on without YouTube', async () => {
    const { onSkip } = setup({ 'GET /api/youtube/status': notConnected })
    await userEvent.click(await screen.findByRole('button', { name: 'Continue without YouTube chat' }))
    expect(onSkip).toHaveBeenCalled()
  })

  it('explains when YouTube is not set up on the server, and still allows skipping', async () => {
    const { onSkip } = setup({
      'GET /api/youtube/status': notConnected,
      'POST /api/youtube/connect': json(503, { message: 'YouTube integration is not configured' }),
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Connect YouTube' }))
    expect(await screen.findByText('YouTube is not set up on this server')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Continue without YouTube chat' }))
    expect(onSkip).toHaveBeenCalled()
  })

  it('reports any other failure to start, with the server’s message', async () => {
    setup({ 'GET /api/youtube/status': notConnected, 'POST /api/youtube/connect': json(500, { message: 'Something broke' }) })
    await userEvent.click(await screen.findByRole('button', { name: 'Connect YouTube' }))
    expect(await screen.findByText('Could not start the connection')).toBeInTheDocument()
    expect(screen.getByText('Something broke')).toBeInTheDocument()
  })

  it('offers a retry when the status check itself fails', async () => {
    const { calls } = stubApi({ 'GET /api/youtube/status': json(500, { message: 'boom' }) })
    renderWithProviders(<YouTubeConnect onContinue={vi.fn()} onSkip={vi.fn()} />)
    expect(await screen.findByText('Could not check your YouTube connection')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/status')).length).toBe(2))
  })
})
