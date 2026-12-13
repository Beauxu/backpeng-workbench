import { setApiKey } from '@/api/client'

export const SSO_TOKEN_PATH = '/api/ekko/sso-token'
export const DEFAULT_SSO_EXPIRES_IN_SECONDS = 600

export class SsoUnauthenticatedError extends Error {
  readonly status: number

  constructor(status: number) {
    super(`Workbench authentication required (${status})`)
    this.name = 'SsoUnauthenticatedError'
    this.status = status
  }
}

export interface SsoTokenResponse {
  token?: unknown
  jwt?: unknown
  access_token?: unknown
  expires_in?: unknown
}

export interface SsoTokenResult {
  token: string
  expiresInSeconds: number
}

export interface SsoRefreshController {
  stop: () => void
  refresh: () => Promise<void>
}

function ssoUrl(): string {
  return new URL(SSO_TOKEN_PATH, window.location.origin).href
}

function redirectToWorkbenchLogin(): never {
  const loginUrl = new URL('/', window.location.origin).href
  if (window.top && window.top !== window) window.top.location.assign(loginUrl)
  else window.location.assign(loginUrl)
  throw new SsoUnauthenticatedError(401)
}

async function requestSsoToken(): Promise<SsoTokenResult> {
  const response = await fetch(ssoUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
    credentials: 'same-origin',
  })
  if (response.status === 401 || response.status === 403) redirectToWorkbenchLogin()
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`Ekko SSO bootstrap failed (${response.status}): ${text || response.statusText}`)
  }
  const body = await response.json() as SsoTokenResponse
  const token = [body.token, body.jwt, body.access_token].find(
    value => typeof value === 'string' && value.length > 0,
  ) as string | undefined
  if (!token) throw new Error('Ekko SSO bootstrap returned no token')
  const expiresInSeconds = Number(body.expires_in)
  return {
    token,
    expiresInSeconds: Number.isFinite(expiresInSeconds) && expiresInSeconds > 0
      ? expiresInSeconds
      : DEFAULT_SSO_EXPIRES_IN_SECONDS,
  }
}

let tokenExpiresAt = 0
let activeController: SsoRefreshController | null = null

export async function bootstrapEkkoSso(): Promise<SsoTokenResult> {
  const result = await requestSsoToken()
  setApiKey(result.token)
  tokenExpiresAt = Date.now() + result.expiresInSeconds * 1000
  return result
}

/**
 * Refresh the SSO token only when it has expired or is within `marginMs` of
 * expiry. Used on foreground/wake so a token that expired while the page was
 * frozen is renewed before sockets reconnect — without disturbing a healthy
 * session whose token is still valid.
 */
export async function refreshEkkoSsoIfStale(marginMs = 15_000): Promise<void> {
  if (!activeController) return
  if (Date.now() < tokenExpiresAt - marginMs) return
  await activeController.refresh()
}

export function scheduleEkkoSsoRefresh(
  initial: SsoTokenResult,
  onTemporaryError?: (error: unknown, retry: () => void) => void,
): SsoRefreshController {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = (expiresInSeconds: number) => {
    if (stopped) return
    timer = setTimeout(() => { void refresh() }, Math.max(0, expiresInSeconds * 1000 * 0.8))
  }
  const refresh = async (): Promise<void> => {
    if (stopped) return
    try {
      const result = await requestSsoToken()
      setApiKey(result.token)
      tokenExpiresAt = Date.now() + result.expiresInSeconds * 1000
      schedule(result.expiresInSeconds)
    } catch (error) {
      if (error instanceof SsoUnauthenticatedError) return
      onTemporaryError?.(error, () => { void refresh() })
      if (!stopped) timer = setTimeout(() => { void refresh() }, 30_000)
    }
  }
  schedule(initial.expiresInSeconds)
  tokenExpiresAt = Date.now() + initial.expiresInSeconds * 1000
  // A frozen/throttled page (mobile background, hidden iframe) can miss the
  // scheduled refresh; renew on return to foreground if the token is stale.
  const onVisible = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      void refreshEkkoSsoIfStale()
    }
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
  const controller: SsoRefreshController = {
    stop: () => {
      stopped = true
      if (timer !== undefined) clearTimeout(timer)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
      if (activeController === controller) activeController = null
    },
    refresh,
  }
  activeController = controller
  return controller
}
