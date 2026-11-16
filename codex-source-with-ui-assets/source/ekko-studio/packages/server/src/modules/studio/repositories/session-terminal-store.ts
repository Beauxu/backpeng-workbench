/**
 * 会话 → 执行终端（server / hand / box）的最近一次绑定。
 *
 * 前端把用户的终端选择存在 localStorage（`ekko.session.terminal.v1`），服务端原本
 * 只在每轮 run 里被动接收 `terminal`；一旦某次 run 没带（后台继续、旧页面、别的客户端），
 * `scopeMcpServersByTerminal()` 就会 `return servers` 全放，模型能看见三套执行工具。
 *
 * 这张表补的就是"缺省时用上次那个"：带了就覆盖（切换永远即时生效），没带就沿用，
 * 从来没有过则由调用方按最保守的 server 兜底。与会话同库，删会话时一起清。
 */
import { getDb } from '../infrastructure/database'

export type SessionTerminalKind = 'server' | 'hand' | 'box'

export interface SessionTerminalBinding {
  session_id: string
  profile: string
  terminal: SessionTerminalKind
  device_id: string | null
  updated_at: number
}

const TABLE = 'session_terminal_bindings'
/** 只是"上次用哪台"，不需要长期存档；留足活跃会话即可，超出按最近使用裁剪。 */
const MAX_ROWS = 5000
const PRUNE_EVERY = 200

const initialized = new WeakSet<object>()
let writesSincePrune = 0

export function isSessionTerminalKind(value: unknown): value is SessionTerminalKind {
  return value === 'server' || value === 'hand' || value === 'box'
}

function database() {
  const db = getDb()
  if (!db) return null
  if (!initialized.has(db)) {
    db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (
      session_id TEXT PRIMARY KEY,
      profile TEXT NOT NULL DEFAULT '',
      terminal TEXT NOT NULL,
      device_id TEXT,
      updated_at INTEGER NOT NULL
    )`)
    initialized.add(db)
  }
  return db
}

export function getSessionTerminalBinding(sessionId: string | null | undefined): SessionTerminalBinding | null {
  if (!sessionId) return null
  const db = database()
  if (!db) return null
  const row = db.prepare(`SELECT session_id, profile, terminal, device_id, updated_at FROM ${TABLE} WHERE session_id=?`)
    .get(sessionId) as unknown as SessionTerminalBinding | undefined
  if (!row || !isSessionTerminalKind(row.terminal)) return null
  return row
}

export function saveSessionTerminalBinding(input: {
  sessionId: string
  terminal: SessionTerminalKind
  deviceId?: string | null
  profile?: string
}): void {
  const { sessionId, terminal } = input
  if (!sessionId || !isSessionTerminalKind(terminal)) return
  const db = database()
  if (!db) return
  // hand 之外没有具体设备，清掉旧值，避免下次切回 hand 还指着一台关机的机器。
  const deviceId = terminal === 'hand' ? (input.deviceId ? String(input.deviceId).trim() || null : null) : null
  db.prepare(`INSERT INTO ${TABLE} (session_id, profile, terminal, device_id, updated_at)
    VALUES (?,?,?,?,?)
    ON CONFLICT(session_id) DO UPDATE SET
      profile=excluded.profile, terminal=excluded.terminal, device_id=excluded.device_id, updated_at=excluded.updated_at`)
    .run(sessionId, input.profile || '', terminal, deviceId, Date.now())
  if (++writesSincePrune >= PRUNE_EVERY) {
    writesSincePrune = 0
    try {
      db.prepare(`DELETE FROM ${TABLE} WHERE session_id NOT IN (
        SELECT session_id FROM ${TABLE} ORDER BY updated_at DESC LIMIT ?
      )`).run(MAX_ROWS)
    } catch {}
  }
}

export function clearSessionTerminalBinding(sessionId: string | null | undefined): void {
  if (!sessionId) return
  const db = database()
  if (!db) return
  try {
    db.prepare(`DELETE FROM ${TABLE} WHERE session_id=?`).run(sessionId)
  } catch {}
}

export interface ResolvedSessionTerminal {
  terminal: SessionTerminalKind | undefined
  deviceId?: string
  from: 'run' | 'sticky' | 'default' | 'none'
}

/**
 * 解析这一轮实际生效的执行终端（P3-B：服务端记"最近一次"）。
 *
 * - 前端带了 `terminal`：立刻用它，并覆盖会话记录 —— 切换永远即时生效，不粘旧值；
 * - 没带：沿用上次记录（后台继续、旧页面、别的客户端都不会掉回"三套全放"）；
 * - 从来没有过：按最保守的 server 兜底，宁可少给工具也不全放。
 */
export function resolveSessionTerminal(input: {
  sessionId?: string
  requested?: unknown
  deviceId?: unknown
  profile: string
  sticky: boolean
}): ResolvedSessionTerminal {
  const deviceId = typeof input.deviceId === 'string' && input.deviceId.trim() ? input.deviceId.trim() : undefined
  const asked = isSessionTerminalKind(input.requested) ? input.requested : undefined
  if (asked) {
    if (input.sessionId) {
      try {
        saveSessionTerminalBinding({
          sessionId: input.sessionId,
          terminal: asked,
          deviceId: asked === 'hand' ? deviceId : null,
          profile: input.profile,
        })
      } catch {}
    }
    return { terminal: asked, deviceId: asked === 'hand' ? deviceId : undefined, from: 'run' }
  }
  if (!input.sticky) return { terminal: undefined, from: 'none' }
  let stored: SessionTerminalBinding | null = null
  try {
    stored = getSessionTerminalBinding(input.sessionId)
  } catch {}
  if (stored) return { terminal: stored.terminal, deviceId: stored.device_id || undefined, from: 'sticky' }
  return { terminal: 'server', from: 'default' }
}

