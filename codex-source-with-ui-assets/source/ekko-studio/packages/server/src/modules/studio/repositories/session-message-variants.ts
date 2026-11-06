/**
 * Message version history for edits and regenerations.
 *
 * The live transcript stays in `messages`. Each anchor (a user message) can
 * keep up to two snapshots of the run segment that follows it, so a user can
 * switch between the current answer and the previous one. Snapshots store the
 * whole segment (assistant + tool rows) rather than just text, otherwise a
 * restored version would lose tool cards and file changes.
 */
import { getDb, isSqliteAvailable } from '../infrastructure/database'
import {
  COMPRESSION_SNAPSHOT_TABLE,
  MESSAGES_TABLE,
  SESSION_MESSAGE_VARIANTS_TABLE,
  SESSIONS_TABLE,
  SESSION_TASKS_TABLE,
  TASK_PLANS_TABLE,
  WORKSPACE_RUN_CHANGES_TABLE,
  WORKSPACE_RUN_CHANGE_FILES_TABLE,
} from '../infrastructure/database/schemas'
import { normalizeMessageContentForStorageRole } from './message-content'
import { getCompressionSnapshot } from './compression-snapshot'

const VARIANTS_TABLE = SESSION_MESSAGE_VARIANTS_TABLE
const MAX_STORED_VARIANTS = 2

export interface MessageVariantSummary {
  /** Total versions available for this anchor, including the live one. */
  count: number
  /** 1-based position of the live version. */
  active: number
  /** Stored slot ids ordered oldest to newest; the live version sits last when unsaved. */
  slots: number[]
}

interface StoredVariantRow {
  variant_index: number
  messages_json: string
  active: number
  created_at: number
}

interface SnapshotMessage {
  id: number
  session_id: string
  role: string
  content: string
  display_role: string | null
  display_content: string | null
  tool_call_id: string | null
  tool_calls: string | null
  tool_name: string | null
  run_marker: string | null
  timestamp: number
  token_count: number | null
  finish_reason: string | null
  reasoning: string | null
  reasoning_details: string | null
  reasoning_content: string | null
}

export class SessionMessageVariantsError extends Error {
  status: number

  constructor(message: string, status = 400) {
    super(message)
    this.name = 'SessionMessageVariantsError'
    this.status = status
  }
}

function requireDb() {
  if (!isSqliteAvailable()) throw new SessionMessageVariantsError('Message storage is unavailable', 503)
  return getDb()!
}

function variantRows(db: any, sessionId: string, anchorMessageId: number): StoredVariantRow[] {
  return db.prepare(`SELECT variant_index, messages_json, active, created_at
    FROM ${VARIANTS_TABLE} WHERE session_id = ? AND anchor_message_id = ?
    ORDER BY variant_index`).all(sessionId, anchorMessageId) as StoredVariantRow[]
}

function readTail(db: any, sessionId: string, anchorMessageId: number): SnapshotMessage[] {
  return db.prepare(`SELECT id, session_id, role, content, display_role, display_content, tool_call_id,
      tool_calls, tool_name, run_marker, timestamp, token_count, finish_reason, reasoning,
      reasoning_details, reasoning_content
    FROM ${MESSAGES_TABLE} WHERE session_id = ? AND id > ? ORDER BY id`)
    .all(sessionId, anchorMessageId) as SnapshotMessage[]
}

function readMessage(db: any, sessionId: string, messageId: number) {
  return db.prepare(`SELECT id, role, content FROM ${MESSAGES_TABLE}
    WHERE session_id = ? AND id = ?`).get(sessionId, messageId) as
    { id: number; role: string; content: string } | undefined
}

/** Resolve which user message owns the answer segment a row belongs to. */
function resolveAnchor(db: any, sessionId: string, messageId: number, mode: 'edit' | 'regenerate') {
  const message = readMessage(db, sessionId, messageId)
  if (!message) throw new SessionMessageVariantsError('Message not found', 404)
  if (mode === 'edit') {
    if (message.role !== 'user') {
      throw new SessionMessageVariantsError('Only user messages can be edited', 400)
    }
    return message
  }
  if (message.role === 'user') return message
  if (message.role !== 'assistant' && message.role !== 'tool') {
    throw new SessionMessageVariantsError('Regenerate is only available for answers', 400)
  }
  const anchor = db.prepare(`SELECT id, role, content FROM ${MESSAGES_TABLE}
    WHERE session_id = ? AND id < ? AND role = 'user' ORDER BY id DESC LIMIT 1`)
    .get(sessionId, messageId) as { id: number; role: string; content: string } | undefined
  if (!anchor) throw new SessionMessageVariantsError('No user message found for this answer', 404)
  return anchor
}

function assertNotCompressed(db: any, sessionId: string, anchorMessageId: number) {
  const snapshot = getCompressionSnapshot(sessionId)
  const cursor = snapshot?.compressedThroughMessageId
  if (!snapshot || cursor == null) return
  const session = db.prepare(`SELECT history_revision FROM ${SESSIONS_TABLE} WHERE id = ?`)
    .get(sessionId) as { history_revision: number } | undefined
  if (session?.history_revision !== snapshot.historyRevision) return
  if (anchorMessageId <= cursor) {
    throw new SessionMessageVariantsError('This message is already inside the compressed context and cannot be rewritten', 409)
  }
}

/**
 * Remove the live segment after `anchorMessageId`.
 * `purgeSideEffects` also drops task links and workspace-run cards; version
 * switching keeps them so the restored snapshot still renders its cards.
 */
function deleteTailRows(db: any, sessionId: string, anchorMessageId: number, purgeSideEffects: boolean) {
  const rows = db.prepare(`SELECT id, run_marker FROM ${MESSAGES_TABLE}
    WHERE session_id = ? AND id > ? ORDER BY id`).all(sessionId, anchorMessageId) as
    Array<{ id: number; run_marker: string | null }>
  const remove = db.prepare(`DELETE FROM ${MESSAGES_TABLE} WHERE session_id = ? AND id = ?`)
  const removeChanges = db.prepare(`DELETE FROM ${WORKSPACE_RUN_CHANGES_TABLE} WHERE session_id = ? AND assistant_message_id = ?`)
  const removeFiles = db.prepare(`DELETE FROM ${WORKSPACE_RUN_CHANGE_FILES_TABLE} WHERE change_id IN
    (SELECT change_id FROM ${WORKSPACE_RUN_CHANGES_TABLE} WHERE session_id = ? AND assistant_message_id = ?)`)
  const removeTasksBySource = db.prepare(`DELETE FROM ${SESSION_TASKS_TABLE} WHERE session_id = ? AND source_message_id = ?`)
  const clearTaskEvidence = db.prepare(`UPDATE ${SESSION_TASKS_TABLE} SET status = 'open',
    completion_evidence = '', evidence_message_id = NULL, completed_at = NULL, updated_at = ?
    WHERE session_id = ? AND evidence_message_id = ?`)
  const removePlan = db.prepare(`DELETE FROM ${TASK_PLANS_TABLE} WHERE session_id = ? AND run_id = ?`)
  const runMarkers = new Set<string>()
  for (const row of rows) {
    if (purgeSideEffects) {
      removeTasksBySource.run(sessionId, row.id)
      clearTaskEvidence.run(Date.now(), sessionId, row.id)
      removeFiles.run(sessionId, String(row.id))
      removeChanges.run(sessionId, String(row.id))
    }
    remove.run(sessionId, row.id)
    if (row.run_marker?.trim()) runMarkers.add(row.run_marker.trim())
  }
  if (purgeSideEffects) {
    for (const marker of runMarkers) removePlan.run(sessionId, marker)
    db.prepare(`DELETE FROM ${TASK_PLANS_TABLE} WHERE session_id = ?
      AND NOT EXISTS (SELECT 1 FROM ${MESSAGES_TABLE} WHERE session_id = ?)`).run(sessionId, sessionId)
  }
  return rows
}

function insertSnapshotMessages(db: any, sessionId: string, messages: SnapshotMessage[]) {
  if (!messages.length) return 0
  const exists = db.prepare(`SELECT 1 FROM ${MESSAGES_TABLE} WHERE id = ?`)
  const insertAuto = db.prepare(`INSERT INTO ${MESSAGES_TABLE}
    (session_id, role, content, display_role, display_content, tool_call_id, tool_calls, tool_name,
     run_marker, timestamp, token_count, finish_reason, reasoning, reasoning_details, reasoning_content)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const insertWithId = db.prepare(`INSERT INTO ${MESSAGES_TABLE}
    (id, session_id, role, content, display_role, display_content, tool_call_id, tool_calls, tool_name,
     run_marker, timestamp, token_count, finish_reason, reasoning, reasoning_details, reasoning_content)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  for (const message of messages) {
    const values = [
      sessionId,
      message.role,
      normalizeMessageContentForStorageRole(message.role, message.content ?? ''),
      message.display_role ?? null,
      message.display_content ?? null,
      message.tool_call_id ?? null,
      message.tool_calls ?? null,
      message.tool_name ?? null,
      message.run_marker ?? null,
      Number(message.timestamp) || Math.floor(Date.now() / 1000),
      message.token_count ?? null,
      message.finish_reason ?? null,
      message.reasoning ?? null,
      message.reasoning_details ?? null,
      message.reasoning_content ?? null,
    ]
    const id = Number(message.id)
    if (Number.isSafeInteger(id) && id > 0 && !exists.get(id)) insertWithId.run(id, ...values)
    else insertAuto.run(...values)
  }
  return messages.length
}

function bumpHistory(db: any, sessionId: string, expectedRevision: number) {
  db.prepare(`UPDATE ${COMPRESSION_SNAPSHOT_TABLE} SET history_revision = ? WHERE session_id = ?`)
    .run(expectedRevision + 1, sessionId)
  db.prepare(`UPDATE ${SESSIONS_TABLE} SET
    history_revision = history_revision + 1, history_cleared_at = ?,
    task_summary_revision = task_summary_revision + 1, task_summary_updated_at = 0,
    message_count = (SELECT COUNT(*) FROM ${MESSAGES_TABLE} WHERE session_id = ?),
    tool_call_count = (SELECT COALESCE(SUM(CASE WHEN json_valid(tool_calls) THEN json_array_length(tool_calls) ELSE 0 END), 0) FROM ${MESSAGES_TABLE} WHERE session_id = ?),
    preview = COALESCE((SELECT SUBSTR(REPLACE(REPLACE(content, CHAR(10), ' '), CHAR(13), ' '), 1, 100) FROM ${MESSAGES_TABLE} WHERE session_id = ? AND role = 'user' ORDER BY id LIMIT 1), ''),
    last_active = COALESCE((SELECT MAX(timestamp) FROM ${MESSAGES_TABLE} WHERE session_id = ?), started_at)
    WHERE id = ?`).run(Date.now(), sessionId, sessionId, sessionId, sessionId, sessionId)
}

function checkRevision(db: any, sessionId: string, expectedRevision: number) {
  const session = db.prepare(`SELECT history_revision FROM ${SESSIONS_TABLE} WHERE id = ?`)
    .get(sessionId) as { history_revision: number } | undefined
  if (!session || session.history_revision !== expectedRevision) {
    throw new SessionMessageVariantsError('Message history changed. Reload the conversation.', 409)
  }
}

/** Per-anchor version counts for one session, used to render the switcher. */
export function listSessionMessageVariants(sessionId: string): Record<string, MessageVariantSummary> {
  if (!isSqliteAvailable()) return {}
  const db = getDb()!
  const rows = db.prepare(`SELECT anchor_message_id, variant_index, active, created_at FROM ${VARIANTS_TABLE}
    WHERE session_id = ? ORDER BY anchor_message_id, created_at, variant_index`).all(sessionId) as
    Array<{ anchor_message_id: number; variant_index: number; active: number; created_at: number }>
  const grouped = new Map<number, Array<{ variant_index: number; active: number }>>()
  for (const row of rows) {
    const list = grouped.get(row.anchor_message_id) || []
    list.push({ variant_index: row.variant_index, active: row.active })
    grouped.set(row.anchor_message_id, list)
  }
  const result: Record<string, MessageVariantSummary> = {}
  for (const [anchorId, list] of grouped) {
    const activeIndex = list.findIndex(row => row.active === 1)
    const count = list.length + (activeIndex >= 0 ? 0 : 1)
    const active = activeIndex >= 0 ? activeIndex + 1 : count
    result[String(anchorId)] = {
      count: Math.max(count, 1),
      active,
      slots: list.map(row => row.variant_index),
    }
  }
  return result
}

export interface RewindResult {
  anchor_message_id: number
  anchor_content: string
  deleted: number
  historyRevision: number
}

/**
 * Snapshot the segment after `messageId`'s anchor, then delete it.
 * `edit` also rewrites the anchor user message so the next run picks the new
 * text up from history; `regenerate` keeps the anchor untouched.
 */
export function rewindSessionMessages(input: {
  sessionId: string
  messageId: number
  mode: 'edit' | 'regenerate'
  content?: string
  expectedRevision: number
}): RewindResult {
  const db = requireDb()
  const { sessionId, messageId, mode, expectedRevision } = input
  db.exec('BEGIN')
  try {
    checkRevision(db, sessionId, expectedRevision)
    const anchor = resolveAnchor(db, sessionId, messageId, mode)
    assertNotCompressed(db, sessionId, anchor.id)
    const newContent = mode === 'edit' ? String(input.content ?? '') : null
    if (mode === 'edit' && !newContent?.trim()) {
      throw new SessionMessageVariantsError('Message content cannot be empty', 400)
    }
    const tail = readTail(db, sessionId, anchor.id)
    if (tail.length) {
      const tailJson = JSON.stringify(tail)
      const rows = variantRows(db, sessionId, anchor.id)
      const activeRow = rows.find(row => row.active === 1)
      if (activeRow) {
        db.prepare(`DELETE FROM ${VARIANTS_TABLE} WHERE session_id = ? AND anchor_message_id = ? AND variant_index <> ?`)
          .run(sessionId, anchor.id, activeRow.variant_index)
        db.prepare(`UPDATE ${VARIANTS_TABLE} SET messages_json = ?, active = 0, created_at = ?
          WHERE session_id = ? AND anchor_message_id = ? AND variant_index = ?`)
          .run(tailJson, Date.now(), sessionId, anchor.id, activeRow.variant_index)
      } else if (rows.length) {
        // Two-version policy: the displaced live answer replaces the oldest
        // stored snapshot, so regenerating repeatedly never grows the table.
        const keep = rows[0]
        db.prepare(`DELETE FROM ${VARIANTS_TABLE} WHERE session_id = ? AND anchor_message_id = ? AND variant_index <> ?`)
          .run(sessionId, anchor.id, keep.variant_index)
        db.prepare(`UPDATE ${VARIANTS_TABLE} SET messages_json = ?, active = 0, created_at = ?
          WHERE session_id = ? AND anchor_message_id = ? AND variant_index = ?`)
          .run(tailJson, Date.now(), sessionId, anchor.id, keep.variant_index)
      } else {
        db.prepare(`INSERT INTO ${VARIANTS_TABLE}
          (session_id, anchor_message_id, variant_index, messages_json, active, created_at)
          VALUES (?, ?, 0, ?, 0, ?)`).run(sessionId, anchor.id, tailJson, Date.now())
      }
    }
    deleteTailRows(db, sessionId, anchor.id, true)
    if (mode === 'edit' && newContent != null && newContent !== anchor.content) {
      db.prepare(`UPDATE ${MESSAGES_TABLE} SET content = ? WHERE session_id = ? AND id = ?`)
        .run(normalizeMessageContentForStorageRole(anchor.role, newContent), sessionId, anchor.id)
    }
    bumpHistory(db, sessionId, expectedRevision)
    db.exec('COMMIT')
    return {
      anchor_message_id: anchor.id,
      anchor_content: newContent ?? anchor.content,
      deleted: tail.length,
      historyRevision: expectedRevision + 1,
    }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export interface ActivateVariantResult {
  anchor_message_id: number
  restored: number
  historyRevision: number
}

/** Swap the live segment for one of the stored snapshots. */
export function activateSessionMessageVariant(input: {
  sessionId: string
  anchorMessageId: number
  variantIndex: number
  expectedRevision: number
}): ActivateVariantResult {
  const db = requireDb()
  const { sessionId, anchorMessageId, variantIndex, expectedRevision } = input
  db.exec('BEGIN')
  try {
    checkRevision(db, sessionId, expectedRevision)
    assertNotCompressed(db, sessionId, anchorMessageId)
    const rows = variantRows(db, sessionId, anchorMessageId)
    const target = rows.find(row => row.variant_index === variantIndex)
    if (!target) throw new SessionMessageVariantsError('Version not found', 404)
    if (target.active === 1) {
      db.exec('COMMIT')
      return { anchor_message_id: anchorMessageId, restored: 0, historyRevision: expectedRevision }
    }
    const liveTail = readTail(db, sessionId, anchorMessageId)
    const activeRow = rows.find(row => row.active === 1)
    if (liveTail.length && !activeRow) {
      const used = new Set(rows.map(row => row.variant_index))
      let free = Array.from({ length: MAX_STORED_VARIANTS }, (_, index) => index)
        .find(index => !used.has(index))
      if (free == null) {
        const drop = rows.find(row => row.variant_index !== variantIndex)
        if (drop) {
          db.prepare(`DELETE FROM ${VARIANTS_TABLE} WHERE session_id = ? AND anchor_message_id = ? AND variant_index = ?`)
            .run(sessionId, anchorMessageId, drop.variant_index)
          free = drop.variant_index
        }
      }
      if (free != null) {
        db.prepare(`INSERT OR REPLACE INTO ${VARIANTS_TABLE}
          (session_id, anchor_message_id, variant_index, messages_json, active, created_at)
          VALUES (?, ?, ?, ?, 0, ?)`)
          .run(sessionId, anchorMessageId, free, JSON.stringify(liveTail), Date.now())
      }
    }
    deleteTailRows(db, sessionId, anchorMessageId, false)
    let restored: SnapshotMessage[] = []
    try {
      restored = JSON.parse(target.messages_json || '[]')
      if (!Array.isArray(restored)) restored = []
    } catch {
      restored = []
    }
    insertSnapshotMessages(db, sessionId, restored)
    db.prepare(`UPDATE ${VARIANTS_TABLE} SET active = CASE WHEN variant_index = ? THEN 1 ELSE 0 END
      WHERE session_id = ? AND anchor_message_id = ?`).run(variantIndex, sessionId, anchorMessageId)
    bumpHistory(db, sessionId, expectedRevision)
    db.exec('COMMIT')
    return {
      anchor_message_id: anchorMessageId,
      restored: restored.length,
      historyRevision: expectedRevision + 1,
    }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function deleteSessionMessageVariants(sessionId: string, anchorMessageId?: number): number {
  if (!isSqliteAvailable()) return 0
  const db = getDb()!
  const result = anchorMessageId == null
    ? db.prepare(`DELETE FROM ${VARIANTS_TABLE} WHERE session_id = ?`).run(sessionId)
    : db.prepare(`DELETE FROM ${VARIANTS_TABLE} WHERE session_id = ? AND anchor_message_id = ?`).run(sessionId, anchorMessageId)
  return Number(result.changes || 0)
}