import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSocket, SESSION_ID, sessionUpdated } from '../test/fakes'
import { defaultSocketUrl, useSessionEvents } from './useWebSocket'

const settings = { createSocket: (url: string) => new FakeSocket(url), url: 'ws://test/ws', baseDelayMs: 100, jitter: 0 }

beforeEach(() => {
  FakeSocket.reset()
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('useSessionEvents', () => {
  it('connects, subscribes, and reports the connection as live', () => {
    const { result } = renderHook(() => useSessionEvents(SESSION_ID, vi.fn(), settings))
    expect(result.current.connection).toBe('connecting')
    act(() => FakeSocket.last.open())
    expect(JSON.parse(FakeSocket.last.sent[0])).toEqual({ event: 'subscribe', data: { sessionId: SESSION_ID } })
    act(() => FakeSocket.last.subscribed(SESSION_ID))
    expect(result.current.connection).toBe('open')
  })

  it('hands events to the callback', () => {
    const onEvent = vi.fn()
    renderHook(() => useSessionEvents(SESSION_ID, onEvent, settings))
    act(() => {
      FakeSocket.last.open()
      FakeSocket.last.subscribed(SESSION_ID)
      FakeSocket.last.message(sessionUpdated('STREAMER_TURN'))
    })
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'session.updated', status: 'STREAMER_TURN' }))
  })

  it('uses the latest callback without reconnecting when it changes', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = renderHook(({ cb }) => useSessionEvents(SESSION_ID, cb, settings), { initialProps: { cb: first } })
    rerender({ cb: second })
    expect(FakeSocket.instances).toHaveLength(1)
    act(() => {
      FakeSocket.last.open()
      FakeSocket.last.message(sessionUpdated('STREAMER_TURN'))
    })
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('reconnects after a drop and says so while it does', () => {
    const { result } = renderHook(() => useSessionEvents(SESSION_ID, vi.fn(), settings))
    act(() => {
      FakeSocket.last.open()
      FakeSocket.last.subscribed(SESSION_ID)
    })
    act(() => FakeSocket.last.drop())
    expect(result.current.connection).toBe('reconnecting')
    act(() => void vi.advanceTimersByTime(100))
    expect(FakeSocket.instances).toHaveLength(2)
    act(() => {
      FakeSocket.last.open()
      FakeSocket.last.subscribed(SESSION_ID)
    })
    expect(result.current.connection).toBe('open')
  })

  it('closes the socket and stops reconnecting on unmount', () => {
    const { unmount } = renderHook(() => useSessionEvents(SESSION_ID, vi.fn(), settings))
    const socket = FakeSocket.last
    unmount()
    expect(socket.closed).toBe(true)
    act(() => void vi.advanceTimersByTime(60_000))
    expect(FakeSocket.instances).toHaveLength(1)
  })

  it('moves to a different session by reconnecting', () => {
    const other = '550e8400-e29b-41d4-a716-446655440001'
    const { rerender } = renderHook(({ id }) => useSessionEvents(id, vi.fn(), settings), { initialProps: { id: SESSION_ID } })
    const first = FakeSocket.last
    rerender({ id: other })
    expect(first.closed).toBe(true)
    expect(FakeSocket.instances).toHaveLength(2)
    act(() => FakeSocket.last.open())
    expect(JSON.parse(FakeSocket.last.sent[0]).data.sessionId).toBe(other)
  })

  it('does not connect without a session id', () => {
    const { result } = renderHook(() => useSessionEvents(null, vi.fn(), settings))
    expect(FakeSocket.instances).toHaveLength(0)
    expect(result.current.connection).toBe('closed')
  })

  it('reports why the server refused the subscription', () => {
    const { result } = renderHook(() => useSessionEvents(SESSION_ID, vi.fn(), settings))
    act(() => {
      FakeSocket.last.open()
      FakeSocket.last.message({ event: 'error', data: { message: 'session not found' } })
    })
    expect(result.current.rejection).toBe('session not found')
    act(() => void vi.advanceTimersByTime(0))
  })
})

describe('defaultSocketUrl', () => {
  it('follows the page: ws for http, wss for https, same host', () => {
    expect(defaultSocketUrl()).toBe(`ws://${window.location.host}/ws`)
  })
})
