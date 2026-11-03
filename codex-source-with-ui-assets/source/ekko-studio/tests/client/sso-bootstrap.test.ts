// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const setApiKey = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', () => ({ setApiKey }))

import {
  bootstrapEkkoSso,
  scheduleEkkoSsoRefresh,
  SsoUnauthenticatedError,
} from '@/api/ekko/sso-bootstrap'

describe('Ekko SSO bootstrap', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setApiKey.mockReset()
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('posts same-origin JSON and stores the returned token', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(
      JSON.stringify({ token: 'first-token', expires_in: 600 }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ))

    await expect(bootstrapEkkoSso()).resolves.toEqual({
      token: 'first-token',
      expiresInSeconds: 600,
    })
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:3000/api/ekko/sso-token',
      expect.objectContaining({
        method: 'POST',
        body: '{}',
        credentials: 'same-origin',
      }),
    )
    expect(setApiKey).toHaveBeenCalledWith('first-token')
  })

  it('refreshes at 80% of expires_in and updates the API key', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ token: 'first', expires_in: 10 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ jwt: 'second', expires_in: 20 }), { status: 200 }))

    const initial = await bootstrapEkkoSso()
    const controller = scheduleEkkoSsoRefresh(initial)
    await vi.advanceTimersByTimeAsync(7999)
    expect(setApiKey).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await Promise.resolve()
    expect(setApiKey).toHaveBeenLastCalledWith('second')
    controller.stop()
  })

  it('reports temporary refresh failures and provides a retry callback', async () => {
    let retryRefresh: (() => void) | undefined
    const onTemporaryError = vi.fn((_error: unknown, retry: () => void) => {
      retryRefresh = retry
    })
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ token: 'first', expires_in: 1 }), { status: 200 }))
      .mockResolvedValueOnce(new Response('temporary failure', { status: 503, statusText: 'Unavailable' }))

    const initial = await bootstrapEkkoSso()
    const controller = scheduleEkkoSsoRefresh(initial, onTemporaryError)
    await vi.advanceTimersByTimeAsync(800)
    await Promise.resolve()
    expect(onTemporaryError).toHaveBeenCalledOnce()
    expect(retryRefresh).toEqual(expect.any(Function))
    controller.stop()
  })

  it.each([401, 403])('redirects unauthenticated status %s to same-origin root', async status => {
    vi.mocked(fetch).mockResolvedValue(new Response('', { status }))
    const assign = vi.fn()
    vi.stubGlobal('window', { location: { origin: 'http://localhost:3000', assign } })
    await expect(bootstrapEkkoSso()).rejects.toBeInstanceOf(SsoUnauthenticatedError)
    expect(assign).toHaveBeenCalledWith('http://localhost:3000/')
  })
})
