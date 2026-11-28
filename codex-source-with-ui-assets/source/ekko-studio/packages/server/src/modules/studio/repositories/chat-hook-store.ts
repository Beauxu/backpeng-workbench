import { createHash, randomBytes, randomUUID } from 'crypto'
import { getDb } from '../infrastructure/database'
import { CHAT_HOOK_ENDPOINTS_TABLE, CHAT_HOOK_EVENTS_TABLE } from '../infrastructure/database/schemas'

export interface ChatHookEndpointRecord {
  id: string
  name: string
  token_prefix: string
  session_id: string
  profile: string
  prompt_template: string
  default_kind: string
  enabled: boolean
  rate_limit_per_min: number
  last_used_at: number
  created_at: number
  updated_at: number
}

export interface ChatHookEndpointInput {
  name: string
  session_id: string
  profile?: string
  prompt_template?: string
  default_kind?: string
  enabled?: boolean
  rate_limit_per_min?: number
}

export interface ChatHookEventRecord {
  id: string
  hook_id: string
  kind: string
  source: string
  event_id: string
  status: string
  run_id: string
  session_id: string
  error: string
  prompt_chars: number
  created_at: number
}

export const DEFAULT_HOOK_PROMPT_TEMPLATE = [
  '[外部事件] kind={{kind}} source={{source}} event_id={{event_id}}',
  '',
  '{{text}}',
].join('\n')

export function hashHookToken(token: string): string {
  return createHash('sha256').update(token.trim()).digest('hex')
}

export function generateHookToken(): string {
  return `hook_${randomBytes(24).toString('hex')}`
}

function mapEndpoint(row: Record<string, unknown>): ChatHookEndpointRecord {
  return {
    id: String(row.id || ''),
    name: String(row.name || ''),
    token_prefix: String(row.token_prefix || ''),
    session_id: String(row.session_id || ''),
    profile: String(row.profile || 'default'),
    prompt_template: String(row.prompt_template || ''),
    default_kind: String(row.default_kind || 'external.event'),
    enabled: Boolean(row.enabled),
    rate_limit_per_min: Number(row.rate_limit_per_min ?? 30),
    last_used_at: Number(row.last_used_at || 0),
    created_at: Number(row.created_at || 0),
    updated_at: Number(row.updated_at || 0),
  }
}

function mapEvent(row: Record<string, unknown>): ChatHookEventRecord {
  return {
    id: String(row.id || ''),
    hook_id: String(row.hook_id || ''),
    kind: String(row.kind || ''),
    source: String(row.source || ''),
    event_id: String(row.event_id || ''),
    status: String(row.status || ''),
    run_id: String(row.run_id || ''),
    session_id: String(row.session_id || ''),
    error: String(row.error || ''),
    prompt_chars: Number(row.prompt_chars || 0),
    created_at: Number(row.created_at || 0),
  }
}

export function listChatHookEndpoints(): ChatHookEndpointRecord[] {
  const db = getDb()
  if (!db) return []
  return (db.prepare(
    `SELECT * FROM ${CHAT_HOOK_ENDPOINTS_TABLE} ORDER BY created_at ASC`,
  ).all() as Record<string, unknown>[]).map(mapEndpoint)
}

export function getChatHookEndpoint(id: string): ChatHookEndpointRecord | null {
  const db = getDb()
  if (!db) return null
  const row = db.prepare(`SELECT * FROM ${CHAT_HOOK_ENDPOINTS_TABLE} WHERE id = ?`).get(id) as Record<string, unknown> | undefined
  return row ? mapEndpoint(row) : null
}

export function findChatHookEndpointByToken(token: string): ChatHookEndpointRecord | null {
  const db = getDb()
  const trimmed = String(token || '').trim()
  if (!db || !trimmed) return null
  const row = db.prepare(`SELECT * FROM ${CHAT_HOOK_ENDPOINTS_TABLE} WHERE token_hash = ?`)
    .get(hashHookToken(trimmed)) as Record<string, unknown> | undefined
  return row ? mapEndpoint(row) : null
}

export function createChatHookEndpoint(input: ChatHookEndpointInput): { endpoint: ChatHookEndpointRecord; token: string } | null {
  const db = getDb()
  if (!db) return null
  const id = randomUUID()
  const token = generateHookToken()
  const timestamp = Date.now()
  db.prepare(
    `INSERT INTO ${CHAT_HOOK_ENDPOINTS_TABLE}
     (id, name, token_hash, token_prefix, session_id, profile, prompt_template, default_kind, enabled, rate_limit_per_min, last_used_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.name,
    hashHookToken(token),
    token.slice(0, 12),
    input.session_id,
    input.profile || 'default',
    input.prompt_template || '',
    input.default_kind || 'external.event',
    input.enabled === false ? 0 : 1,
    input.rate_limit_per_min ?? 30,
    0,
    timestamp,
    timestamp,
  )
  const endpoint = getChatHookEndpoint(id)
  return endpoint ? { endpoint, token } : null
}

export function updateChatHookEndpoint(
  id: string,
  input: Partial<ChatHookEndpointInput>,
): ChatHookEndpointRecord | null {
  const db = getDb()
  const current = getChatHookEndpoint(id)
  if (!db || !current) return null
  db.prepare(
    `UPDATE ${CHAT_HOOK_ENDPOINTS_TABLE}
     SET name = ?, session_id = ?, profile = ?, prompt_template = ?, default_kind = ?,
         enabled = ?, rate_limit_per_min = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    input.name ?? current.name,
    input.session_id ?? current.session_id,
    input.profile ?? current.profile,
    input.prompt_template ?? current.prompt_template,
    input.default_kind ?? current.default_kind,
    input.enabled === undefined ? (current.enabled ? 1 : 0) : (input.enabled ? 1 : 0),
    input.rate_limit_per_min ?? current.rate_limit_per_min,
    Date.now(),
    id,
  )
  return getChatHookEndpoint(id)
}

export function deleteChatHookEndpoint(id: string): boolean {
  const db = getDb()
  if (!db) return false
  db.prepare(`DELETE FROM ${CHAT_HOOK_EVENTS_TABLE} WHERE hook_id = ?`).run(id)
  return Number(db.prepare(`DELETE FROM ${CHAT_HOOK_ENDPOINTS_TABLE} WHERE id = ?`).run(id).changes) > 0
}

export function rotateChatHookToken(id: string): { endpoint: ChatHookEndpointRecord; token: string } | null {
  const db = getDb()
  if (!db || !getChatHookEndpoint(id)) return null
  const token = generateHookToken()
  db.prepare(
    `UPDATE ${CHAT_HOOK_ENDPOINTS_TABLE} SET token_hash = ?, token_prefix = ?, updated_at = ? WHERE id = ?`,
  ).run(hashHookToken(token), token.slice(0, 12), Date.now(), id)
  const endpoint = getChatHookEndpoint(id)
  return endpoint ? { endpoint, token } : null
}

export function touchChatHookEndpoint(id: string): void {
  const db = getDb()
  if (!db) return
  db.prepare(`UPDATE ${CHAT_HOOK_ENDPOINTS_TABLE} SET last_used_at = ? WHERE id = ?`).run(Date.now(), id)
}

/** Insert an audit row. Returns false when the event_id was already accepted (idempotent replay). */
export function insertChatHookEvent(input: {
  hook_id: string
  kind: string
  source?: string
  event_id?: string
  status: string
  session_id?: string
  prompt_chars?: number
}): ChatHookEventRecord | null {
  const db = getDb()
  if (!db) return null
  const id = randomUUID()
  try {
    db.prepare(
      `INSERT INTO ${CHAT_HOOK_EVENTS_TABLE}
       (id, hook_id, kind, source, event_id, status, run_id, session_id, error, prompt_chars, created_at)
       VALUES (?, ?, ?, ?, ?, ?, '', ?, '', ?, ?)`,
    ).run(
      id,
      input.hook_id,
      input.kind,
      input.source || '',
      input.event_id || '',
      input.status,
      input.session_id || '',
      input.prompt_chars || 0,
      Date.now(),
    )
  } catch {
    return null
  }
  return getChatHookEvent(id)
}

export function getChatHookEvent(id: string): ChatHookEventRecord | null {
  const db = getDb()
  if (!db) return null
  const row = db.prepare(`SELECT * FROM ${CHAT_HOOK_EVENTS_TABLE} WHERE id = ?`).get(id) as Record<string, unknown> | undefined
  return row ? mapEvent(row) : null
}

export function updateChatHookEvent(
  id: string,
  patch: { status?: string; run_id?: string; error?: string },
): void {
  const db = getDb()
  if (!db) return
  const current = getChatHookEvent(id)
  if (!current) return
  db.prepare(
    `UPDATE ${CHAT_HOOK_EVENTS_TABLE} SET status = ?, run_id = ?, error = ? WHERE id = ?`,
  ).run(
    patch.status ?? current.status,
    patch.run_id ?? current.run_id,
    patch.error ?? current.error,
    id,
  )
}

export function countRecentHookEvents(hookId: string, sinceMs: number): number {
  const db = getDb()
  if (!db) return 0
  const row = db.prepare(
    `SELECT COUNT(*) AS n FROM ${CHAT_HOOK_EVENTS_TABLE}
     WHERE hook_id = ? AND created_at >= ? AND status <> 'duplicate'`,
  ).get(hookId, sinceMs) as { n?: number } | undefined
  return Number(row?.n || 0)
}

export function listChatHookEvents(limit = 50, hookId?: string): ChatHookEventRecord[] {
  const db = getDb()
  if (!db) return []
  const capped = Math.max(1, Math.min(200, limit))
  const rows = hookId
    ? db.prepare(`SELECT * FROM ${CHAT_HOOK_EVENTS_TABLE} WHERE hook_id = ? ORDER BY created_at DESC LIMIT ?`).all(hookId, capped)
    : db.prepare(`SELECT * FROM ${CHAT_HOOK_EVENTS_TABLE} ORDER BY created_at DESC LIMIT ?`).all(capped)
  return (rows as Record<string, unknown>[]).map(mapEvent)
}
