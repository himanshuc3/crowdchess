import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import type { Broadcast } from '@crowdchess/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BROADCASTS, json, renderWithProviders, stubApi as stubAll, USER, VERIFIED_USER, type Handler } from '../test/utils'
import { ConnectStep } from './ConnectStep'

const CONNECTED = json(200, { connected: true, channelId: 'UCabc', channelTitle: 'Ada plays chess' })
const NOT_CONNECTED = json(200, { connected: false, channelId: null, channelTitle: null })
const LIVE: Broadcast[] = [
  { id: 'dQw4w9WgXcQ', title: 'Chess vs chat', status: 'active', liveChatId: 'chat-1', scheduledStartTime: '2026-11-07T18:00:00Z' },
  { id: 'aaaaaaaaaaa', title: 'Tomorrow’s stream', status: 'upcoming', liveChatId: 'chat-2', scheduledStartTime: '2026-11-08T18:00:00Z' },
  { id: 'bbbbbbbbbbb', title: 'Chat switched off', status: 'upcoming', liveChatId: null, scheduledStartTime: null },
]

function Harness({ onContinue = vi.fn(), onSkip = vi.fn(), onRedirect = vi.fn() }: { onContinue?: () => void; onSkip?: () => void; onRedirect?: (url: string) => void }) {
  const [value, setValue] = useState<Broadcast | null>(null)
  return <ConnectStep value={value} onChange={setValue} onContinue={onContinue} onSkip={onSkip} onRedirect={onRedirect} />
}

afterEach(() => vi.unstubAllGlobals())

/** The API, with a streamer who already verified their Lichess account unless a test says otherwise. */
const stubApi = (routes: Record<string, Handler>) => stubAll({ 'GET /api/auth/me': json(200, { user: VERIFIED_USER }), ...routes })

describe('ConnectStep: not connected yet', () => {
  it('offers to connect YouTube, and only ever sends the browser to Google', async () => {
    stubApi({ 'GET /api/youtube/status': NOT_CONNECTED, 'POST /api/youtube/connect': json(200, { redirectUrl: 'https://accounts.google.com/o/oauth2/v2/auth?x=1', state: 's' }) })
    const onRedirect = vi.fn()
    renderWithProviders(<Harness onRedirect={onRedirect} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Connect YouTube' }))
    await waitFor(() => expect(onRedirect).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/v2/auth?x=1'))
    expect(screen.getByRole('button', { name: 'Continue to configure' })).toBeDisabled()
  })

  it('refuses to follow a redirect to anywhere else, and says so', async () => {
    stubApi({ 'GET /api/youtube/status': NOT_CONNECTED, 'POST /api/youtube/connect': json(200, { redirectUrl: 'https://evil.example/phish', state: 's' }) })
    const onRedirect = vi.fn()
    renderWithProviders(<Harness onRedirect={onRedirect} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Connect YouTube' }))
    expect(await screen.findByText('Refused to open an unexpected address')).toBeInTheDocument()
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('explains when YouTube is not set up on the server, and still lets the streamer carry on', async () => {
    stubApi({ 'GET /api/youtube/status': NOT_CONNECTED, 'POST /api/youtube/connect': json(503, { message: 'YouTube is not configured' }) })
    const onSkip = vi.fn()
    renderWithProviders(<Harness onSkip={onSkip} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Connect YouTube' }))
    expect(await screen.findByText('YouTube is not set up on this server')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Continue without a stream' }))
    expect(onSkip).toHaveBeenCalled()
  })

  it('shows another failure to start the connection as an error', async () => {
    stubApi({ 'GET /api/youtube/status': NOT_CONNECTED, 'POST /api/youtube/connect': json(500, { message: 'boom' }) })
    renderWithProviders(<Harness />)
    await userEvent.click(await screen.findByRole('button', { name: 'Connect YouTube' }))
    expect(await screen.findByText('Could not start the connection')).toBeInTheDocument()
    expect(screen.getByText('boom')).toBeInTheDocument()
  })

  it('says when the connection could not be checked, and checks again on request', async () => {
    let calls = 0
    stubApi({ 'GET /api/youtube/status': () => (++calls === 1 ? json(500, { message: 'down' })() : CONNECTED()), 'GET /api/youtube/broadcasts': json(200, { broadcasts: LIVE }) })
    renderWithProviders(<Harness />)
    expect(await screen.findByText('Could not check your YouTube connection')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Choose the stream to play on')).toBeInTheDocument()
  })
})

describe('ConnectStep: connected', () => {
  const connected = (broadcasts: Broadcast[] = LIVE) => stubApi({ 'GET /api/youtube/status': CONNECTED, 'GET /api/youtube/broadcasts': json(200, { broadcasts }) })

  it('lists the streams: live ones marked, scheduled ones dated, and ones without chat unavailable', async () => {
    connected()
    renderWithProviders(<Harness />)
    expect(await screen.findByText('Chess vs chat')).toBeInTheDocument()
    expect(screen.getByText('LIVE')).toBeInTheDocument()
    expect(screen.getByText(/Scheduled · Nov 8, \d{2}:\d{2}/)).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Select Chat switched off' })).toBeDisabled()
    expect(screen.getByText(/chat unavailable/)).toBeInTheDocument()
  })

  it('needs a stream chosen before continuing, then continues', async () => {
    connected()
    const onContinue = vi.fn()
    renderWithProviders(<Harness onContinue={onContinue} />)
    await screen.findByText('Chess vs chat')
    expect(screen.getByRole('button', { name: 'Continue to configure' })).toBeDisabled()
    await userEvent.click(screen.getByRole('radio', { name: 'Select Tomorrow’s stream' }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue to configure' }))
    expect(onContinue).toHaveBeenCalled()
  })

  it('ticks off what is ready in the chat connection panel as the stream is chosen', async () => {
    connected()
    renderWithProviders(<Harness />)
    await screen.findByText('Chess vs chat')
    const checks = () => within(screen.getByRole('list', { name: 'Connection checks' })).getAllByRole('listitem')
    expect(within(checks()[0]).getByLabelText('Done')).toBeInTheDocument() // permission: connected
    expect(within(checks()[0]).getByText('Channel: Ada plays chess')).toBeInTheDocument()
    expect(within(checks()[1]).getByLabelText('Not yet')).toBeInTheDocument() // no stream yet
    expect(within(checks()[2]).getByLabelText('Not yet')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: 'Select Chess vs chat' }))
    expect(within(checks()[1]).getByLabelText('Done')).toBeInTheDocument()
    expect(within(checks()[2]).getByLabelText('Done')).toBeInTheDocument()
  })

  it('says so when there are no streams, and Refresh asks again', async () => {
    const api = connected([])
    renderWithProviders(<Harness />)
    expect(await screen.findByText(/No live or upcoming streams/)).toBeInTheDocument()
    const before = api.calls.filter((c) => c.url === '/api/youtube/broadcasts').length
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(api.calls.filter((c) => c.url === '/api/youtube/broadcasts').length).toBe(before + 1))
  })

  it('finds a pasted stream link among the channel’s streams and selects it', async () => {
    connected()
    renderWithProviders(<Harness />)
    await screen.findByText('Chess vs chat')
    await userEvent.type(screen.getByLabelText('Paste a stream link'), 'https://youtu.be/dQw4w9WgXcQ')
    await userEvent.click(screen.getByRole('button', { name: 'Find stream' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Selected: Chess vs chat')
    expect(screen.getByRole('radio', { name: 'Select Chess vs chat' })).toBeChecked()
  })

  it.each([
    ['not a link at all', /does not look like a YouTube stream link/],
    ['https://youtu.be/zzzzzzzzzzz', /not one of your channel’s live or upcoming streams/],
    ['https://youtu.be/bbbbbbbbbbb', /has no live chat/],
  ])('explains why %s was not accepted, and selects nothing', async (link, message) => {
    connected()
    renderWithProviders(<Harness />)
    await screen.findByText('Chess vs chat')
    await userEvent.type(screen.getByLabelText('Paste a stream link'), link)
    await userEvent.click(screen.getByRole('button', { name: 'Find stream' }))
    expect(await screen.findByRole('status')).toHaveTextContent(message)
    expect(screen.getByRole('button', { name: 'Continue to configure' })).toBeDisabled()
  })

  it('finds the link when Enter is pressed in the box', async () => {
    connected()
    renderWithProviders(<Harness />)
    await screen.findByText('Chess vs chat')
    await userEvent.type(screen.getByLabelText('Paste a stream link'), 'https://youtu.be/aaaaaaaaaaa{Enter}')
    expect(await screen.findByRole('status')).toHaveTextContent('Selected: Tomorrow’s stream')
  })

  it('asks to connect again when YouTube says the connection is gone', async () => {
    stubApi({ 'GET /api/youtube/status': CONNECTED, 'GET /api/youtube/broadcasts': json(409, { message: 'YouTube is not connected' }) })
    renderWithProviders(<Harness />)
    expect(await screen.findByText('YouTube is not connected')).toBeInTheDocument()
  })

  it('shows any other failure to list the streams, with a way to retry', async () => {
    let calls = 0
    stubApi({ 'GET /api/youtube/status': CONNECTED, 'GET /api/youtube/broadcasts': () => (++calls === 1 ? json(500, { message: 'quota exceeded' })() : json(200, { broadcasts: LIVE })()) })
    renderWithProviders(<Harness />)
    expect(await screen.findByText('Could not load your streams')).toBeInTheDocument()
    expect(screen.getByText(/quota exceeded/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Chess vs chat')).toBeInTheDocument()
  })

  it('offers a different Google account, which goes through Google again', async () => {
    stubApi({ 'GET /api/youtube/status': CONNECTED, 'GET /api/youtube/broadcasts': json(200, { broadcasts: BROADCASTS }), 'POST /api/youtube/connect': json(200, { redirectUrl: 'https://accounts.google.com/x', state: 's' }) })
    const onRedirect = vi.fn()
    renderWithProviders(<Harness onRedirect={onRedirect} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Use a different account' }))
    await waitFor(() => expect(onRedirect).toHaveBeenCalledWith('https://accounts.google.com/x'))
  })

  it('keeps the slider-free paste box reachable only once connected (not shown before)', async () => {
    stubApi({ 'GET /api/youtube/status': NOT_CONNECTED })
    renderWithProviders(<Harness />)
    await screen.findByRole('button', { name: 'Connect YouTube' })
    expect(screen.queryByLabelText('Paste a stream link')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Continue without a stream' }))
  })
})

describe('ConnectStep: Lichess account', () => {
  const unverified = { 'GET /api/auth/me': json(200, { user: USER }), 'GET /api/youtube/status': CONNECTED, 'GET /api/youtube/broadcasts': json(200, { broadcasts: LIVE }) }

  it('asks to verify the Lichess account, and only ever sends the browser to Lichess', async () => {
    stubApi({ ...unverified, 'POST /api/lichess/verify': json(200, { redirectUrl: 'https://lichess.org/oauth?state=s' }) })
    const onRedirect = vi.fn()
    renderWithProviders(<Harness onRedirect={onRedirect} />)
    expect(await screen.findByText('Only a challenge from this account will start the game.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Verify with Lichess' }))
    await waitFor(() => expect(onRedirect).toHaveBeenCalledWith('https://lichess.org/oauth?state=s'))
  })

  it('refuses to follow a verification address that is not Lichess', async () => {
    stubApi({ ...unverified, 'POST /api/lichess/verify': json(200, { redirectUrl: 'https://evil.example/oauth' }) })
    const onRedirect = vi.fn()
    renderWithProviders(<Harness onRedirect={onRedirect} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Verify with Lichess' }))
    expect(await screen.findByText(/somewhere other than Lichess/)).toBeInTheDocument()
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('does not continue, with a stream or without one, until the account is verified, and says why', async () => {
    const onSkip = vi.fn()
    stubApi(unverified)
    renderWithProviders(<Harness onSkip={onSkip} />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Select Chess vs chat' }))
    const next = screen.getByRole('button', { name: 'Continue to configure' })
    expect(next).toBeDisabled()
    expect(next).toHaveAccessibleDescription('Verify your Lichess account to continue.')
    await userEvent.click(screen.getByRole('button', { name: 'Continue without a stream' }))
    expect(onSkip).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('Verify your Lichess account first')
  })

  it('shows the verified account, and offers to verify a different one', async () => {
    stubApi({ 'GET /api/youtube/status': CONNECTED, 'GET /api/youtube/broadcasts': json(200, { broadcasts: LIVE }), 'POST /api/lichess/verify': json(200, { redirectUrl: 'https://lichess.org/oauth?username=magnus_c' }) })
    const onRedirect = vi.fn()
    renderWithProviders(<Harness onRedirect={onRedirect} />)
    expect(await screen.findByText('Account: magnus_c')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Verify a different account' }))
    await waitFor(() => expect(onRedirect).toHaveBeenCalled())
  })

  it('says when Lichess verification is not set up on the server', async () => {
    stubApi({ ...unverified, 'POST /api/lichess/verify': json(503, { message: 'not configured' }) })
    renderWithProviders(<Harness />)
    await userEvent.click(await screen.findByRole('button', { name: 'Verify with Lichess' }))
    expect(await screen.findByText('Lichess verification is not set up on this server')).toBeInTheDocument()
  })
})
