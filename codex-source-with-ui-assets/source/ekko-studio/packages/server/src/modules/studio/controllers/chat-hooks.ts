import type { Context } from 'koa'
import {
  DEFAULT_HOOK_PROMPT_TEMPLATE,
  countRecentHookEvents,
  createChatHookEndpoint,
  deleteChatHookEndpoint,
  findChatHookEndpointByToken,
  getChatHookEndpoint,
  insertChatHookEvent,
  listChatHookEndpoints,
  listChatHookEvents,
  rotateChatHookToken,
  touchChatHookEndpoint,
  updateChatHookEndpoint,
  updateChatHookEvent,
  type ChatHookEndpointRecord,
} from '../public/chat-hooks'
import { getSession } from '../repositories/session-store'
import { findFirstUser } from '../repositories/users-store'
import { issueUserJwt } from '../middleware/auth'
import { runChatViaSocket } from '../services/chat-run/socket-run'

const MAX_NAME = 100
const MAX_SOURCE = 120
const MAX_EVENT_ID = 200
const MAX_TEXT = 8_000
const MAX_PROMPT = 16_000
const KIND_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i
const RUN_TIMEOUT_MS = 15 * 60 * 1000

function publicEndpoint(endpoint: ChatHookEndpointRecord, extra: Record<string, unknown> = {}) {
  return {
    id: endpoint.id,
    name: endpoint.name,
    token_prefix: endpoint.token_prefix,
    session_id: endpoint.session_id,
    profile: endpoint.profile,
    prompt_template: endpoint.prompt_template,
    default_kind: endpoint.default_kind,
    enabled: endpoint.enabled,
    rate_limit_per_min: endpoint.rate_limit_per_min,
    last_used_at: endpoint.last_used_at,
    created_at: endpoint.created_at,
    updated_at: endpoint.updated_at,
    ...extra,
  }
}

function hookUrl(ctx: Context, token: string): string {
  // 生产里 Ekko 挂在工作台 /ekko 前缀下，内网 host 对外不可达，
  // 用 HOOK_PUBLIC_BASE_URL 指定外部基址（如 https://work.backpeng.com/ekko）。
  const base = String(process.env.HOOK_PUBLIC_BASE_URL || '').trim().replace(/\/$/, '')
  if (base) return `${base}/hooks/${token}`
  const origin = `${ctx.protocol}://${ctx.host}`
  return `${origin.replace(/\/$/, '')}/hooks/${token}`
}

function text(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max)
}

function normalizeKind(value: unknown, fallback: string): string {
  const raw = text(value, 64)
  if (!raw) return fallback || 'external.event'
  return KIND_PATTERN.test(raw) ? raw : (fallback || 'external.event')
}

function normalizeSessionId(value: unknown): string {
  return text(value, 200)
}

function renderPrompt(template: string, vars: Record<string, string>): string {
  const tpl = (template || '').trim() || DEFAULT_HOOK_PROMPT_TEMPLATE
  return tpl.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => vars[key] ?? '').slice(0, MAX_PROMPT)
}

function bodyObject(ctx: Context): Record<string, unknown> {
  const body = ctx.request.body
  if (body && typeof body === 'object' && !Array.isArray(body)) return body as Record<string, unknown>
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch {
      return { text: body }
    }
  }
  return {}
}

async function readRawBody(ctx: Context): Promise<string> {
  if (typeof ctx.request.body === 'string' && ctx.request.body) return ctx.request.body
  const chunks: Buffer[] = []
  return new Promise((resolve) => {
    let done = false
    let size = 0
    const finish = () => {
      if (done) return
      done = true
      resolve(Buffer.concat(chunks).toString('utf8'))
    }
    ctx.req.on('data', (chunk: Buffer) => {
      if (done) return
      size += chunk.length
      if (size > 64 * 1024) {
        finish()
        return
      }
      chunks.push(Buffer.from(chunk))
    })
    ctx.req.on('end', finish)
    ctx.req.on('error', finish)
    setTimeout(finish, 2_000)
  })
}

// 同一会话的入口投递串行执行：并发 run 会让 Ekko 排队，排队后的事件不回到原 socket，
// 状态就永远停在 accepted。按 session_id 串起来，一条跑完再跑下一条。
const sessionRunQueues = new Map<string, Promise<void>>()

function enqueueHookRun(hook: ChatHookEndpointRecord, eventId: string, prompt: string): void {
  const key = hook.session_id
  const previous = sessionRunQueues.get(key) ?? Promise.resolve()
  const next = previous.then(() => startHookRun(hook, eventId, prompt)).catch(() => undefined)
  sessionRunQueues.set(key, next)
  void next.then(() => {
    if (sessionRunQueues.get(key) === next) sessionRunQueues.delete(key)
  })
}

async function startHookRun(hook: ChatHookEndpointRecord, eventId: string, prompt: string): Promise<void> {
  try {
    const user = findFirstUser()
    if (!user) {
      updateChatHookEvent(eventId, { status: 'failed', error: 'no_user_account' })
      return
    }
    const token = await issueUserJwt(user)
    const result = await runChatViaSocket({
      payload: {
        session_id: hook.session_id,
        input: prompt,
        profile: hook.profile,
        source: 'hook',
      },
      token,
      profile: hook.profile,
      timeoutMs: RUN_TIMEOUT_MS,
    })
    const body = result.body as Record<string, unknown>
    const runId = typeof body.run_id === 'string' ? body.run_id : ''
    if (result.status === 200) {
      updateChatHookEvent(eventId, { status: 'completed', run_id: runId })
    } else if (result.status === 409) {
      updateChatHookEvent(eventId, { status: 'requires_action', run_id: runId, error: 'approval_or_clarification_requested' })
    } else {
      updateChatHookEvent(eventId, {
        status: 'failed',
        run_id: runId,
        error: String(body.error || `status_${result.status}`).slice(0, 500),
      })
    }
  } catch (error) {
    updateChatHookEvent(eventId, { status: 'failed', error: String((error as Error)?.message || error).slice(0, 500) })
  }
}

export function listHooks(ctx: Context) {
  ctx.body = { endpoints: listChatHookEndpoints().map(endpoint => publicEndpoint(endpoint)) }
}

export async function createHook(ctx: Context) {
  const body = bodyObject(ctx)
  const name = text(body.name, MAX_NAME) || '未命名入口'
  const sessionId = normalizeSessionId(body.session_id)
  if (!sessionId) {
    ctx.status = 400
    ctx.body = { error: 'session_id is required' }
    return
  }
  if (!getSession(sessionId)) {
    ctx.status = 400
    ctx.body = { error: 'session_not_found' }
    return
  }
  const created = createChatHookEndpoint({
    name,
    session_id: sessionId,
    profile: text(body.profile, 64) || 'default',
    prompt_template: String(body.prompt_template ?? '').slice(0, 4_000),
    default_kind: normalizeKind(body.default_kind, 'external.event'),
    enabled: body.enabled !== false,
    rate_limit_per_min: Math.max(1, Math.min(600, Number(body.rate_limit_per_min) || 30)),
  })
  if (!created) {
    ctx.status = 500
    ctx.body = { error: 'create_failed' }
    return
  }
  ctx.body = {
    endpoint: publicEndpoint(created.endpoint),
    token: created.token,
    url: hookUrl(ctx, created.token),
    example: `curl -X POST '${hookUrl(ctx, created.token)}' -H 'Content-Type: application/json' -d '{"kind":"external.event","source":"demo","event_id":"<唯一ID>","text":"<事件内容>"}'`,
  }
}

export function updateHook(ctx: Context) {
  const id = String(ctx.params.id || '')
  const current = getChatHookEndpoint(id)
  if (!current) {
    ctx.status = 404
    ctx.body = { error: 'not_found' }
    return
  }
  const body = bodyObject(ctx)
  const sessionId = body.session_id === undefined ? current.session_id : normalizeSessionId(body.session_id)
  if (!sessionId || !getSession(sessionId)) {
    ctx.status = 400
    ctx.body = { error: 'session_not_found' }
    return
  }
  const updated = updateChatHookEndpoint(id, {
    name: body.name === undefined ? current.name : (text(body.name, MAX_NAME) || current.name),
    session_id: sessionId,
    profile: body.profile === undefined ? current.profile : (text(body.profile, 64) || 'default'),
    prompt_template: body.prompt_template === undefined ? current.prompt_template : String(body.prompt_template).slice(0, 4_000),
    default_kind: body.default_kind === undefined ? current.default_kind : normalizeKind(body.default_kind, current.default_kind),
    enabled: body.enabled === undefined ? current.enabled : body.enabled === true,
    rate_limit_per_min: body.rate_limit_per_min === undefined
      ? current.rate_limit_per_min
      : Math.max(1, Math.min(600, Number(body.rate_limit_per_min) || current.rate_limit_per_min)),
  })
  ctx.body = { endpoint: updated ? publicEndpoint(updated) : null }
}

export function removeHook(ctx: Context) {
  const ok = deleteChatHookEndpoint(String(ctx.params.id || ''))
  ctx.status = ok ? 200 : 404
  ctx.body = { success: ok }
}

export function rotateHook(ctx: Context) {
  const id = String(ctx.params.id || '')
  const rotated = rotateChatHookToken(id)
  if (!rotated) {
    ctx.status = 404
    ctx.body = { error: 'not_found' }
    return
  }
  ctx.body = {
    endpoint: publicEndpoint(rotated.endpoint),
    token: rotated.token,
    url: hookUrl(ctx, rotated.token),
  }
}

export function listEvents(ctx: Context) {
  const hookId = String(ctx.query.hook_id || '') || undefined
  const limit = Number(ctx.query.limit) || 50
  ctx.body = { events: listChatHookEvents(limit, hookId) }
}

export async function receiveHook(ctx: Context) {
  const token = String(ctx.params.token || '')
  const hook = findChatHookEndpointByToken(token)
  if (!hook) {
    ctx.status = 401
    ctx.body = { ok: false, error: 'invalid_token' }
    return
  }
  if (!hook.enabled) {
    ctx.status = 403
    ctx.body = { ok: false, error: 'hook_disabled' }
    return
  }

  const since = Date.now() - 60_000
  if (countRecentHookEvents(hook.id, since) >= hook.rate_limit_per_min) {
    ctx.status = 429
    ctx.body = { ok: false, error: 'rate_limited' }
    return
  }

  let body = bodyObject(ctx)
  if (!Object.keys(body).length) {
    const raw = (await readRawBody(ctx)).trim()
    if (raw) {
      try {
        const parsed = JSON.parse(raw)
        body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : { text: raw }
      } catch {
        body = { text: raw }
      }
    }
  }

  const kind = normalizeKind(body.kind, hook.default_kind)
  const source = text(body.source, MAX_SOURCE)
  const eventId = text(body.event_id ?? body.id, MAX_EVENT_ID)
  const rawText = text(body.text ?? body.message ?? body.content, MAX_TEXT)
  if (!rawText && !eventId) {
    ctx.status = 400
    ctx.body = { ok: false, error: 'text is required' }
    return
  }

  const prompt = renderPrompt(hook.prompt_template, {
    kind,
    source,
    event_id: eventId,
    text: rawText,
    hook: hook.name,
  })

  const event = insertChatHookEvent({
    hook_id: hook.id,
    kind,
    source,
    event_id: eventId,
    status: 'accepted',
    session_id: hook.session_id,
    prompt_chars: prompt.length,
  })
  if (!event) {
    ctx.status = 200
    ctx.body = { ok: true, duplicate: true, event_id: eventId }
    return
  }

  touchChatHookEndpoint(hook.id)
  enqueueHookRun(hook, event.id, prompt)

  ctx.status = 202
  ctx.body = { ok: true, accepted: true, event_id: event.id, session_id: hook.session_id }
}
