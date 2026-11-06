import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Broadcast } from '@crowdchess/contracts'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BROADCASTS, json, renderWithProviders, stubApi } from '../test/utils'
import { BroadcastSelect } from './BroadcastSelect'

afterEach(() => vi.unstubAllGlobals())

/** The step is controlled, so wrap it as the setup page does. */
function Harness(props: { onNext?: () => void; onBack?: () => void; onReconnect?: () => void; onChange?: (b: Broadcast | null) => void }) {
  const [value, setValue] = useState<Broadcast | null>(null)
  return (
    <BroadcastSelect
      value={value}
      onChange={(b) => {
        setValue(b)
        props.onChange?.(b)
      }}
      onBack={props.onBack ?? vi.fn()}
      onNext={props.onNext ?? vi.fn()}
      onReconnect={props.onReconnect ?? vi.fn()}
    />
  )
}

describe('BroadcastSelect', () => {
  it('shows a loading state, then the broadcasts with their status', async () => {
    stubApi({ 'GET /api/youtube/broadcasts': json(200, { broadcasts: BROADCASTS }) })
    renderWithProviders(<Harness />)
    expect(screen.getByText('Loading your broadcasts…')).toBeInTheDocument()
    expect(await screen.findByText('Chess vs chat')).toBeInTheDocument()
    expect(screen.getByText('Live now')).toBeInTheDocument()
    expect(screen.getAllByText('Upcoming')).toHaveLength(2)
  })

  it('does not allow continuing until a broadcast is chosen', async () => {
    stubApi({ 'GET /api/youtube/broadcasts': json(200, { broadcasts: BROADCASTS }) })
    renderWithProviders(<Harness />)
    await screen.findByText('Chess vs chat')
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()
  })

  it('selects a broadcast and continues', async () => {
    stubApi({ 'GET /api/youtube/broadcasts': json(200, { broadcasts: BROADCASTS }) })
    const onChange = vi.fn()
    const onNext = vi.fn()
    renderWithProviders(<Harness onChange={onChange} onNext={onNext} />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Select Chess vs chat' }))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'live1' }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(onNext).toHaveBeenCalled()
  })

  it('does not let a broadcast without live chat be chosen, and says why', async () => {
    stubApi({ 'GET /api/youtube/broadcasts': json(200, { broadcasts: BROADCASTS }) })
    renderWithProviders(<Harness />)
    expect(await screen.findByRole('radio', { name: 'Select Chat switched off' })).toBeDisabled()
    expect(screen.getByText(/chat unavailable/)).toBeInTheDocument()
  })

  it('lets the streamer continue with no broadcast, clearing any choice', async () => {
    stubApi({ 'GET /api/youtube/broadcasts': json(200, { broadcasts: BROADCASTS }) })
    const onChange = vi.fn()
    const onNext = vi.fn()
    renderWithProviders(<Harness onChange={onChange} onNext={onNext} />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Select Chess vs chat' }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue without a broadcast' }))
    expect(onChange).toHaveBeenLastCalledWith(null)
    expect(onNext).toHaveBeenCalled()
  })

  it('refreshes the list on request', async () => {
    let n = 0
    const { calls } = stubApi({ 'GET /api/youtube/broadcasts': () => json(200, { broadcasts: n++ === 0 ? [] : BROADCASTS })(null as never) })
    renderWithProviders(<Harness />)
    expect(await screen.findByText(/No live or upcoming broadcasts/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /refresh/i }))
    expect(await screen.findByText('Chess vs chat')).toBeInTheDocument()
    expect(calls.filter((c) => c.url.endsWith('/broadcasts'))).toHaveLength(2)
  })

  it('explains an empty list', async () => {
    stubApi({ 'GET /api/youtube/broadcasts': json(200, { broadcasts: [] }) })
    renderWithProviders(<Harness />)
    expect(await screen.findByText(/Start one in YouTube Studio/)).toBeInTheDocument()
  })

  it('sends the streamer back to connect when YouTube is not connected or access was revoked', async () => {
    for (const status of [409, 401]) {
      stubApi({ 'GET /api/youtube/broadcasts': json(status, { message: 'x' }) })
      const onReconnect = vi.fn()
      const { unmount } = renderWithProviders(<Harness onReconnect={onReconnect} />)
      expect(await screen.findByText('YouTube is not connected')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Connect YouTube' }))
      expect(onReconnect).toHaveBeenCalled()
      unmount()
    }
  })

  it('reports other failures with a retry', async () => {
    const { calls } = stubApi({ 'GET /api/youtube/broadcasts': json(503, { message: 'YouTube is unavailable right now' }) })
    renderWithProviders(<Harness />)
    expect(await screen.findByText('Could not load your broadcasts')).toBeInTheDocument()
    expect(screen.getByText('YouTube is unavailable right now')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(calls).toHaveLength(2))
  })

  it('goes back', async () => {
    stubApi({ 'GET /api/youtube/broadcasts': json(200, { broadcasts: BROADCASTS }) })
    const onBack = vi.fn()
    renderWithProviders(<Harness onBack={onBack} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalled()
  })
})
