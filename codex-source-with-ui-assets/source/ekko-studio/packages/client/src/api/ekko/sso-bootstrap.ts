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

export async function bootstrapEkkoSso(): Promise<SsoTokenResult> {
  const result = await requestSsoToken()
  setApiKey(result.token)
  return result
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
      schedule(result.expiresInSeconds)
    } catch (error) {
      if (error instanceof SsoUnauthenticatedError) return
      onTemporaryError?.(error, () => { void refresh() })
      if (!stopped) timer = setTimeout(() => { void refresh() }, 30_000)
    }
  }
  schedule(initial.expiresInSeconds)
  return {
    stop: () => {
      stopped = true
      if (timer !== undefined) clearTimeout(timer)
    },
    refresh,
  }
}
