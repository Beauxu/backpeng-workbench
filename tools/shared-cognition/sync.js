// Shared Cognition — Ekko/Hermes 记忆互通 MVP
// 双胞胎模型：人格独立（SOUL.md/运行时不动），认知共享（canonical + 双向镜像）
//
// 运行：node --experimental-sqlite ./sync.js [--once] [--interval-sec 30]
//       node --experimental-sqlite ./sync.js --search "关键字"
//       node --experimental-sqlite ./sync.js --repair        # 清掉历史回环行
// 环境变量：
//   COGNITION_EKKO_DB          默认 /srv/workbench/ekko-data/studio/.ekko/ekko.db
//   COGNITION_HERMES_STATE_DB  默认 /srv/workbench/ekko-data/hermes-home/state.db
//   COGNITION_HERMES_MEM_DIR   默认 /srv/workbench/ekko-data/hermes-home/memories
//   COGNITION_DB               默认 /srv/workbench/ekko-data/studio/.ekko/shared-cognition.db
//   COGNITION_PROFILE          默认 default
//   COGNITION_INTERVAL_SEC     默认 30
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const cfg = {
  ekkoDb: process.env.COGNITION_EKKO_DB || '/srv/workbench/ekko-data/studio/.ekko/ekko.db',
  hermesStateDb: process.env.COGNITION_HERMES_STATE_DB || '/srv/workbench/ekko-data/hermes-home/state.db',
  hermesMemDir: process.env.COGNITION_HERMES_MEM_DIR || '/srv/workbench/ekko-data/hermes-home/memories',
  cognitionDb: process.env.COGNITION_DB || '/srv/workbench/ekko-data/studio/.ekko/shared-cognition.db',
  profile: process.env.COGNITION_PROFILE || 'default',
  // 工作台（"身体"）的入口：只读，用来把身体画像写进 canonical
  workbenchUrl: process.env.COGNITION_WORKBENCH_URL || 'http://127.0.0.1:8090',
  workbenchTokenFile: process.env.COGNITION_WORKBENCH_TOKEN_FILE || '/srv/workbench/data/control.token',
  workbenchToken: process.env.COGNITION_WORKBENCH_TOKEN || '',
  workbenchTimeoutMs: Number(process.env.COGNITION_WORKBENCH_TIMEOUT_MS || 5000),
};

// 共享的东西不止两个 agent：工作台本身也是一份认知（"身体"）
const EKKO_FACING_SOURCES = ['hermes', 'workbench'];   // 镜像进 Ekko 记忆
const HERMES_FACING_SOURCES = ['ekko', 'workbench'];   // 写进 Hermes MEMORY.md

// 镜像行标记：任何带此标记的节点都是从对侧镜像来的，不得再回流到 canonical
const MIRROR_MARK = 'shared-cognition';

const CanonicalSchema = `
CREATE TABLE IF NOT EXISTS cognition_nodes (
  id          TEXT PRIMARY KEY,
  key         TEXT NOT NULL,
  type        TEXT NOT NULL DEFAULT 'fact',
  title       TEXT NOT NULL,
  content     TEXT NOT NULL,
  tags        TEXT NOT NULL DEFAULT '',
  entities    TEXT NOT NULL DEFAULT '',
  origin      TEXT NOT NULL DEFAULT '',
  scope       TEXT NOT NULL DEFAULT 'profile',
  source_agent TEXT NOT NULL,          -- 'ekko' | 'hermes'
  status      TEXT NOT NULL DEFAULT 'active',  -- active|superseded|deleted
  revision    INTEGER NOT NULL DEFAULT 1,
  source_ref  TEXT NOT NULL DEFAULT '', -- 原库 id（ekko node id / hermes 消息 hash）
  source_updated_at TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE (source_agent, source_ref)
);
CREATE INDEX IF NOT EXISTS idx_cognition_key ON cognition_nodes(key);
CREATE INDEX IF NOT EXISTS idx_cognition_source_agent ON cognition_nodes(source_agent);
CREATE TABLE IF NOT EXISTS cognition_sync_state (
  source TEXT PRIMARY KEY,
  last_seen TEXT NOT NULL DEFAULT ''
);
`;

// FTS5 trigram：中文检索必须用 trigram，unicode61 会把整句中文当成一个 token
const FTS_SQL = `CREATE VIRTUAL TABLE IF NOT EXISTS cognition_nodes_fts
  USING fts5(id UNINDEXED, title, content, tags, entities, tokenize='trigram')`;

function nowIso() { return new Date().toISOString(); }
function sha16(s) { return crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 16); }
function openDb(p, { mutable = true } = {}) {
  const db = new DatabaseSync(p, { readOnly: !mutable, open: true });
  if (mutable) { db.exec('PRAGMA journal_mode=WAL'); db.exec('PRAGMA busy_timeout=5000'); }
  return db;
}

function ensureFts(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='cognition_nodes_fts'").get();
  let rebuild = false;
  if (row && row.sql && !/trigram/i.test(row.sql)) {
    db.exec('DROP TABLE cognition_nodes_fts');
    rebuild = true;
  }
  db.exec(FTS_SQL);
  if (rebuild) {
    db.exec('DELETE FROM cognition_nodes_fts');
    const rows = db.prepare('SELECT * FROM cognition_nodes').all();
    const ins = db.prepare('INSERT INTO cognition_nodes_fts (id,title,content,tags,entities) VALUES (?,?,?,?,?)');
    for (const r of rows) ins.run(r.id, r.title, r.content, r.tags, r.entities);
    return { rebuilt: rows.length };
  }
  return { rebuilt: 0 };
}
function initCanonical(db) {
  db.exec(CanonicalSchema);
  return ensureFts(db);
}

function canonicalExists(db, sourceAgent, sourceRef) {
  return !!db.prepare('SELECT id FROM cognition_nodes WHERE source_agent = ? AND source_ref = ?')
    .get(sourceAgent, sourceRef);
}
const CHANGE_COLS = ['key', 'type', 'title', 'content', 'tags', 'entities', 'origin', 'scope', 'status', 'revision', 'source_updated_at'];
function upsertCanonical(db, node) {
  const prev = db.prepare('SELECT * FROM cognition_nodes WHERE source_agent = ? AND source_ref = ?')
    .get(node.source_agent, node.source_ref);
  // 无变化就不写库，避免每 30s 全表重写
  if (prev && CHANGE_COLS.every((c) => String(prev[c] ?? '') === String(node[c] ?? ''))) return 'unchanged';
  const existed = !!prev;
  db.prepare(`
    INSERT INTO cognition_nodes (id, key, type, title, content, tags, entities, origin, scope,
      source_agent, status, revision, source_ref, source_updated_at, created_at, updated_at)
    VALUES (@id, @key, @type, @title, @content, @tags, @entities, @origin, @scope,
      @source_agent, @status, @revision, @source_ref, @source_updated_at, @created_at, @updated_at)
    ON CONFLICT(source_agent, source_ref) DO UPDATE SET
      key=excluded.key, title=excluded.title, content=excluded.content, tags=excluded.tags,
      entities=excluded.entities, origin=excluded.origin, scope=excluded.scope,
      status=excluded.status, revision=excluded.revision,
      source_updated_at=excluded.source_updated_at, updated_at=excluded.updated_at
  `).run(node);
  db.prepare('DELETE FROM cognition_nodes_fts WHERE id = ?').run(node.id);
  db.prepare('INSERT INTO cognition_nodes_fts (id, title, content, tags, entities) VALUES (?, ?, ?, ?, ?)')
    .run(node.id, node.title, node.content, node.tags, node.entities);
  return existed ? 'updated' : 'inserted';
}
function setSyncState(db, source, lastSeen) {
  db.prepare('INSERT INTO cognition_sync_state (source, last_seen) VALUES (?, ?) ON CONFLICT(source) DO UPDATE SET last_seen=excluded.last_seen')
    .run(source, lastSeen);
}
function getSyncState(db, source) {
  const row = db.prepare('SELECT last_seen FROM cognition_sync_state WHERE source = ?').get(source);
  return row ? row.last_seen : '';
}
function esc(v) { return String(v ?? '').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function tryParse(s, fallback) { try { return JSON.parse(s || 'null') ?? fallback; } catch { return fallback; } }
function isMirror(originJson) { return String(originJson || '').includes(MIRROR_MARK); }

// ---------- 敏感内容过滤（禁止把凭证搬进共享记忆） ----------
const SENSITIVE = [
  /\bsocks?[45]?:\/\/[^\s"'<>]{6,}/i,
  /https?:\/\/[^\s:@\/]+:[^\s@\/]+@/i,
  /\b(sk-[A-Za-z0-9_\-]{16,})/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b(password|passwd|passphrase|token|secret|api[_-]?key|client[_-]?secret)\b\s*[:=：]\s*\S{4,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];
function looksSensitive(text) {
  return SENSITIVE.some((re) => re.test(String(text || '')));
}

// ---------- Ekko → canonical ----------
function syncEkkoNodes(cognitionDb) {
  if (!fs.existsSync(cfg.ekkoDb)) return { read: 0, inserted: 0, updated: 0, skipped_mirror: 0, skipped_sensitive: 0 };
  const db2 = openDb(cfg.ekkoDb, { mutable: false });
  let rows = [];
  try {
    rows = db2.prepare('SELECT * FROM memory_nodes ORDER BY updated_at').all();
  } finally { db2.close(); }

  let inserted = 0, updated = 0, skippedMirror = 0, skippedSensitive = 0;
  // 同一 (profile,key) 可能有多条历史 revision，只保留最新一条，避免每轮互相覆盖
  const latest = new Map();
  for (const r of rows) {
    if (isMirror(r.origin_json)) { skippedMirror += 1; continue; }
    if (looksSensitive(`${r.title || ''} ${r.content || ''}`)) { skippedSensitive += 1; continue; }
    const n = ekkoNodeToCanonical(r);
    const prev = latest.get(n.source_ref);
    if (!prev || String(n.source_updated_at) >= String(prev.source_updated_at)) latest.set(n.source_ref, n);
  }
  cognitionDb.exec('BEGIN');
  try {
    for (const n of latest.values()) {
      const res = upsertCanonical(cognitionDb, n);
      if (res === 'inserted') inserted += 1; else if (res === 'updated') updated += 1;
    }
    setSyncState(cognitionDb, 'ekko', nowIso());
    cognitionDb.exec('COMMIT');
  } catch (e) { cognitionDb.exec('ROLLBACK'); throw new Error('ekko->canonical failed: ' + e.message); }
  return { read: rows.length, inserted, updated, skipped_mirror: skippedMirror, skipped_sensitive: skippedSensitive };
}
function ekkoNodeToCanonical(r) {
  const sourceRef = `${r.profile_id || 'default'}::${r.key}`;
  return {
    id: r.id,
    key: r.key,
    type: r.type || 'fact',
    title: r.title || '',
    content: r.content || '',
    tags: (tryParse(r.tags_json, []) || []).join(','),
    entities: (tryParse(r.entities_json, []) || []).join(','),
    origin: r.origin_json || '',
    scope: r.scope_type || 'profile',
    source_agent: 'ekko',
    status: r.status || 'active',
    revision: Number(r.revision) || 1,
    source_ref: sourceRef,
    source_updated_at: r.updated_at || '',
    created_at: r.created_at || nowIso(),
    updated_at: r.updated_at || nowIso(),
  };
}

// ---------- canonical → Hermes：写进 MEMORY.md 的托管区块 ----------
// Hermes 内置记忆只读 memories/MEMORY.md 与 USER.md（hermes_cli/memory_setup.py:269），
// 所以侧车文件（ekko-*.md）是无效的，必须写进 MEMORY.md 本体，并且要遵守
// config.yaml 的 memory_char_limit（默认 2200 字符），否则会把用户自己的记忆挤掉。
const BLOCK_BEGIN = '<!-- shared-cognition:begin -->';
const BLOCK_END = '<!-- shared-cognition:end -->';

function hermesHome() { return path.dirname(cfg.hermesMemDir); }

function readMemoryCharLimit() {
  try {
    const y = fs.readFileSync(path.join(hermesHome(), 'config.yaml'), 'utf8');
    const m = y.match(/memory_char_limit:\s*(\d+)/);
    if (m) return Number(m[1]);
  } catch { /* 没配置就用默认 */ }
  return 2200;
}

function oneLine(s, max) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

const TYPE_RANK = { constraint: 0, preference: 1, fact: 2 };

function renderSharedBlock(rows, budget) {
  const header = BLOCK_BEGIN + '\n## 共享认知（Ekko 与工作台自动同步，勿手改本区块）\n';
  const footer = '\n' + BLOCK_END;
  const lines = [];
  let used = header.length + footer.length;
  let omitted = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    const line = `- ${oneLine(r.title || r.key, 50)}：${oneLine(r.content, 150)}`;
    if (used + line.length + 1 > budget) { omitted = rows.length - i; break; }
    lines.push(line);
    used += line.length + 1;
  }
  if (omitted > 0) {
    const tail = `- （另有 ${omitted} 条 Ekko 记忆未展开）`;
    if (used + tail.length + 1 <= budget) lines.push(tail);
  }
  return header + lines.join('\n') + footer;
}

function stripBlock(text) {
  const b = text.indexOf(BLOCK_BEGIN);
  const e = text.indexOf(BLOCK_END);
  if (b >= 0 && e > b) return (text.slice(0, b) + text.slice(e + BLOCK_END.length)).replace(/\s+$/, '');
  return text.replace(/\s+$/, '');
}

function writeAtomic(file, content) {
  const tmp = `${file}.sc-tmp-${process.pid}`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

function mirrorCanonicalToHermes(cognitionDb) {
  fs.mkdirSync(cfg.hermesMemDir, { recursive: true });
  const memoryFile = path.join(cfg.hermesMemDir, 'MEMORY.md');
  const lockFile = `${memoryFile}.lock`;

  // 1. 旧方案留下的独立 md（Hermes 根本不读）挪到备份子目录，不直接删
  let removedLegacy = 0;
  for (const f of fs.readdirSync(cfg.hermesMemDir)) {
    if (!/^ekko-.+\.md$/.test(f)) continue;
    const backupDir = path.join(cfg.hermesMemDir, '.sc-legacy-backup');
    fs.mkdirSync(backupDir, { recursive: true });
    fs.renameSync(path.join(cfg.hermesMemDir, f), path.join(backupDir, f));
    removedLegacy += 1;
  }

  // 2. Hermes 正在写记忆（锁文件新鲜）就跳过本轮，避免抢写
  try {
    if (Date.now() - fs.statSync(lockFile).mtimeMs < 30000) {
      return { wrote: false, skipped: 'locked', removed_legacy: removedLegacy };
    }
  } catch { /* 没有锁文件，继续 */ }

  const rows = cognitionDb.prepare(`
    SELECT * FROM cognition_nodes
    WHERE source_agent IN (${HERMES_FACING_SOURCES.map(() => '?').join(',')})
      AND status = 'active'
    ORDER BY updated_at DESC`).all(...HERMES_FACING_SOURCES);
  // 约束优先，其次偏好，最后事实；同类里新的在前
  rows.sort((a, b) => (TYPE_RANK[a.type] ?? 9) - (TYPE_RANK[b.type] ?? 9));

  const limit = readMemoryCharLimit();
  const existing = fs.existsSync(memoryFile) ? fs.readFileSync(memoryFile, 'utf8') : '';
  const own = stripBlock(existing);               // 用户自有内容，永远不裁剪

  // 3. 预算：整文件不超过 limit 的 90%；共享块最多占整文件一半
  const totalCap = Math.floor(limit * 0.9);
  const room = Math.max(0, Math.min(Math.floor(totalCap * 0.5), totalCap - own.length - 2));

  if (rows.length === 0 || room < 120) {
    const cleaned = own ? `${own}\n` : '';
    if (cleaned !== existing) writeAtomic(memoryFile, cleaned);
    return { wrote: cleaned !== existing, block: 0, chars: cleaned.length, limit, removed_legacy: removedLegacy };
  }

  const block = renderSharedBlock(rows, room);
  const next = `${(own ? `${own}\n\n` : '') + block}\n`;
  if (next === existing) return { wrote: false, block: rows.length, chars: next.length, limit, removed_legacy: removedLegacy };
  writeAtomic(memoryFile, next);
  return { wrote: true, block: rows.length, chars: next.length, limit, removed_legacy: removedLegacy };
}

// ---------- Hermes → canonical ----------
// messages.content 可能是纯文本，也可能是 [{type:'text',text:...},{type:'file',...}] 的 JSON
function normalizeHermesContent(content) {
  const raw = String(content ?? '').trim();
  if (!raw) return '';
  if (raw.startsWith('[') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      const blocks = Array.isArray(parsed) ? parsed : [parsed];
      const texts = [];
      for (const b of blocks) {
        if (!b || typeof b !== 'object') continue;
        if (typeof b.text === 'string' && (b.type === 'text' || b.type === undefined)) texts.push(b.text.trim());
      }
      return texts.filter(Boolean).join('\n').trim();
    } catch { /* 不是 JSON，按原文处理 */ }
  }
  return raw;
}
// 只有带明确"记住/偏好/规则"信号的对话才算认知，其余标 chat 只留在 canonical，不写进 Ekko 记忆
const MEMORY_CUE = /(记住|以后|今后|默认|偏好|习惯|我喜欢|我要你|不要|必须|禁止|规则|设定|统一|本金|仓位|止损|风控|金额|上限|下限|不低于|不超过)/;
function classifyChat(text) { return MEMORY_CUE.test(text) ? 'fact' : 'chat'; }

function syncHermesMessages(cognitionDb) {
  if (!fs.existsSync(cfg.hermesStateDb)) return { read: 0, inserted: 0, updated: 0, skipped: 0 };
  const db2 = openDb(cfg.hermesStateDb, { mutable: false });
  let rows = [];
  try {
    rows = db2.prepare("SELECT id, session_id, role, content, timestamp FROM messages WHERE role = 'user' ORDER BY timestamp").all();
  } catch { db2.close(); return { read: 0, inserted: 0, updated: 0, skipped: 0 }; }
  finally { try { db2.close(); } catch {} }

  let inserted = 0, updated = 0, skipped = 0;
  // 同一段话可能出现在多个 session，按内容 hash 去重，origin 只记第一次出现的 session
  const seen = new Set();
  const batch = [];
  for (const r of rows) {
    const text = normalizeHermesContent(r.content);
    if (text.length < 8) { skipped += 1; continue; }
    if (looksSensitive(text)) { skipped += 1; continue; }
    const h = sha16(text);
    if (seen.has(h)) { skipped += 1; continue; }
    seen.add(h);
    batch.push({ h, text, session: r.session_id, ts: String(r.timestamp ?? '') });
  }
  cognitionDb.exec('BEGIN');
  try {
    for (const b of batch) {
      const text = b.text, h = b.h;
      const res = upsertCanonical(cognitionDb, {
        id: `hermes-msg-${h}`,
        key: `hermes.msg.${h}`,
        type: classifyChat(text),
        title: text.slice(0, 80).replace(/\s+/g, ' '),
        content: text,
        tags: '', entities: '', origin: `session:${b.session}`, scope: 'profile',
        source_agent: 'hermes', status: 'active', revision: 1,
        source_ref: `msg:${h}`, source_updated_at: b.ts,
        created_at: nowIso(), updated_at: nowIso(),
      });
      if (res === 'inserted') inserted += 1; else if (res === 'updated') updated += 1;
    }
    setSyncState(cognitionDb, 'hermes-messages', nowIso());
    cognitionDb.exec('COMMIT');
  } catch (e) { cognitionDb.exec('ROLLBACK'); throw new Error('hermes->canonical failed: ' + e.message); }
  return { read: rows.length, inserted, updated, skipped };
}
function syncHermesMemoryFiles(cognitionDb) {
  if (!fs.existsSync(cfg.hermesMemDir)) return { read: 0, inserted: 0, updated: 0, skipped: 0 };
  const files = fs.readdirSync(cfg.hermesMemDir).filter((f) => f.endsWith('.md'));
  let inserted = 0, updated = 0, skipped = 0;
  cognitionDb.exec('BEGIN');
  try {
    for (const f of files) {
      // 先剥掉共享认知托管区块：那是我自己写进去的镜像，吃回来就成回环
      const raw = stripBlock(fs.readFileSync(path.join(cfg.hermesMemDir, f), 'utf8'));
      if (!raw) { skipped += 1; continue; }
      const m = raw.match(/^---\n([\s\S]*?)\n---\n/);
      const head = m ? m[1] : '';
      const body = m ? raw.slice(m[0].length).trim() : raw.trim();
      const get = (k) => { const mm = head.match(new RegExp(`${k}:\\s*(.+)`)); return mm ? mm[1].trim() : ''; };
      // 跳过自己写到 Hermes 侧的 Ekko 镜像，避免回环
      if (get('source_agent') === 'ekko' || /^ekko-/.test(f)) { skipped += 1; continue; }
      if (!body || looksSensitive(body)) { skipped += 1; continue; }
      const id = get('id') || f.replace(/\.md$/, '');
      const res = upsertCanonical(cognitionDb, {
        id: `hermes-file-${id}`,
        key: get('key') || `hermes.file.${f}`,
        type: get('type') || 'fact',
        title: body.split('\n')[0].replace(/^#\s*/, '').slice(0, 80),
        content: body, tags: '', entities: '', origin: `file:${f}`, scope: 'profile',
        source_agent: 'hermes', status: 'active', revision: 1,
        source_ref: `file:${f}`, source_updated_at: get('updated_at') || '',
        created_at: nowIso(), updated_at: nowIso(),
      });
      if (res === 'inserted') inserted += 1; else if (res === 'updated') updated += 1;
    }
    setSyncState(cognitionDb, 'hermes-files', nowIso());
    cognitionDb.exec('COMMIT');
  } catch (e) { cognitionDb.exec('ROLLBACK'); throw new Error('hermes-files->canonical failed: ' + e.message); }
  return { read: files.length, inserted, updated, skipped };
}

// ---------- canonical → Ekko 镜像 ----------
function mirrorCanonicalToEkko(cognitionDb, { prune = false } = {}) {
  if (!fs.existsSync(cfg.ekkoDb)) return { inserted: 0, updated: 0, pruned: 0 };
  const rows = cognitionDb.prepare(`
    SELECT * FROM cognition_nodes
    WHERE source_agent IN (${EKKO_FACING_SOURCES.map(() => '?').join(',')})
      AND status = 'active' AND type != 'chat'
    ORDER BY updated_at`).all(...EKKO_FACING_SOURCES);
  const ekko = openDb(cfg.ekkoDb, { mutable: true });
  let inserted = 0, updated = 0, pruned = 0;
  try {
    ekko.exec('BEGIN');
    for (const r of rows) {
      const existing = ekko.prepare('SELECT id, content, title FROM memory_nodes WHERE key = ? AND profile_id = ?').get(r.key, cfg.profile);
      const body = `<p>${esc(r.content)}</p>`;
      const origin = JSON.stringify({ host: MIRROR_MARK, source_agent: 'hermes', source_ref: r.source_ref });
      if (!existing) {
        ekko.prepare(`
          INSERT INTO memory_nodes (id, profile_id, domain, category_path_json, category_path_text, type, key, revision, value_json, title, content, status, confidence, importance, tags_json, entities_json, scope_type, scope_namespace, scope_id, origin_json, created_at, updated_at)
          VALUES (?, ?, 'custom', '["custom"]', 'custom', ?, ?, 1, ?, ?, ?, 'active', 0.85, 0.7, '[]', '[]', 'profile', '', '', ?, ?, ?)
        `).run(crypto.randomUUID(), cfg.profile, r.type || 'fact', r.key, JSON.stringify(r.content),
               r.title, body, origin, nowIso(), nowIso());
        inserted += 1;
      } else if (existing.content !== body || existing.title !== r.title) {
        ekko.prepare('UPDATE memory_nodes SET title = ?, content = ?, value_json = ?, updated_at = ? WHERE id = ?')
          .run(r.title, body, JSON.stringify(r.content), nowIso(), existing.id);
        updated += 1;
      }
    }
    ekko.exec('COMMIT');
    if (prune) {
      // 只删"我们自己写进去的镜像行"，且不再需要的那些
      const keep = new Set(rows.map((r) => r.key));
      const mirrors = ekko.prepare("SELECT id, key FROM memory_nodes WHERE origin_json LIKE ?").all(`%${MIRROR_MARK}%`);
      const del = ekko.prepare('DELETE FROM memory_nodes WHERE id = ?');
      ekko.exec('BEGIN');
      try {
        for (const m of mirrors) if (!keep.has(m.key)) { del.run(m.id); pruned += 1; }
        ekko.exec('COMMIT');
      } catch (e) { try { ekko.exec('ROLLBACK'); } catch {} throw e; }
    }
  } catch (e) { try { ekko.exec('ROLLBACK'); } catch {} throw new Error('canonical->ekko failed: ' + e.message); }
  finally { ekko.close(); }
  return { inserted, updated, pruned };
}

// ---------- 检索（trigram FTS + LIKE 兜底，中文短词也能命中） ----------
function searchCognition(cognitionDb, q, limit = 10) {
  const term = String(q || '').trim();
  if (!term) return [];
  const out = new Map();
  const safe = term.replace(/'/g, "''");
  try {
    if (term.length >= 3) {
      for (const r of cognitionDb.prepare(
        `SELECT n.* FROM cognition_nodes_fts f JOIN cognition_nodes n ON n.id = f.id
         WHERE cognition_nodes_fts MATCH ? LIMIT ?`).all(`"${term.replace(/"/g, '""')}"`, limit)) out.set(r.id, r);
    }
  } catch {}
  const like = `%${safe}%`;
  for (const r of cognitionDb.prepare(
    `SELECT * FROM cognition_nodes WHERE status='active' AND (title LIKE ? OR content LIKE ?) LIMIT ?`).all(like, like, limit)) {
    if (!out.has(r.id)) out.set(r.id, r);
  }
  return [...out.values()].slice(0, limit);
}


// ---------- 工作台（身体）→ canonical ----------
// 身体模型不该每轮靠工具现问：把 get_body 的结果落成一条 canonical 事实，
// Ekko 重生后从记忆里就知道自己踩在什么东西上。
function workbenchToken() {
  if (cfg.workbenchToken) return cfg.workbenchToken.trim();
  try { return fs.readFileSync(cfg.workbenchTokenFile, 'utf8').trim(); } catch { return ''; }
}

function renderBodyContent(body) {
  const inner = body.body || {};
  const scale = inner.scale || {};
  const mods = (inner.modules || []).map((m) => (m.version ? `${m.name} ${m.version}` : m.name));
  const ids = (inner.identities || []).map((i) => i.name);
  const rhythm = body.rhythm || {};
  const lines = [];
  if (body.summary) lines.push(body.summary);
  lines.push(`模块 ${inner.modules_total ?? mods.length} 个：${mods.join('、') || '无'}`);
  lines.push(`身份 ${inner.identities_total ?? ids.length} 个：${ids.join('、') || '无'}`);
  lines.push(`待办 ${scale.open_tasks ?? 0} / 完成 ${scale.done_tasks ?? 0} / 逾期 ${scale.overdue_tasks ?? 0}`);
  if (Array.isArray(rhythm.active_hours_local) && rhythm.active_hours_local.length) {
    const off = Number(rhythm.utc_offset_hours ?? 0);
    lines.push(`活跃时段（UTC${off >= 0 ? '+' : ''}${off}）：${rhythm.active_hours_local.join('/')} 点`);
  }
  if (Array.isArray(body.taboos) && body.taboos.length) lines.push(`禁忌目录：${body.taboos.join('、')}`);
  lines.push(`digest: ${body.digest || ''}`);
  return lines.filter(Boolean).join('\n');
}

async function syncWorkbenchBody(cognitionDb) {
  const token = workbenchToken();
  if (!token) return { skipped: 'no_token' };
  let body;
  try {
    const res = await fetch(`${cfg.workbenchUrl}/api/control/invoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ capability: 'workbench.get_body', args: {} }),
      signal: AbortSignal.timeout(cfg.workbenchTimeoutMs),
    });
    if (!res.ok) return { skipped: `http_${res.status}` };
    const data = await res.json();
    body = data && data.result;
  } catch (e) {
    // 工作台没起来不该拖垮其他三条通路
    return { skipped: 'unreachable', error: e.message };
  }
  if (!body || !body.digest) return { skipped: 'no_body' };
  if (looksSensitive(JSON.stringify(body))) return { skipped: 'sensitive' };

  const prev = cognitionDb.prepare(
    "SELECT content FROM cognition_nodes WHERE source_agent = 'workbench' AND source_ref = 'body'").get();
  if (prev && String(prev.content).includes(`digest: ${body.digest}`)) {
    return { unchanged: true, digest: body.digest };
  }

  const inner = body.body || {};
  const scale = inner.scale || {};
  const ts = nowIso();
  cognitionDb.exec('BEGIN');
  let result;
  try {
    result = upsertCanonical(cognitionDb, {
      id: 'workbench-body',
      key: 'workbench.body',
      type: 'fact',
      title: `工作台身体：${inner.modules_total ?? 0} 个模块，${scale.open_tasks ?? 0} 个待办`,
      content: renderBodyContent(body),
      tags: 'workbench,body',
      entities: '',
      origin: 'workbench:get_body',
      scope: 'profile',
      source_agent: 'workbench',
      status: 'active',
      revision: 1,
      source_ref: 'body',
      source_updated_at: ts,
      created_at: ts,
      updated_at: ts,
    });
    cognitionDb.exec('COMMIT');
  } catch (e) { cognitionDb.exec('ROLLBACK'); throw new Error('workbench->canonical failed: ' + e.message); }
  return { [result]: 1, digest: body.digest };
}

// ---------- 主循环 ----------
async function tick(cognitionDb, opts = {}) {
  const body = await syncWorkbenchBody(cognitionDb);
  const ekko = syncEkkoNodes(cognitionDb);
  const mdMirror = mirrorCanonicalToHermes(cognitionDb);
  const msgs = syncHermesMessages(cognitionDb);
  const files = syncHermesMemoryFiles(cognitionDb);
  const back = mirrorCanonicalToEkko(cognitionDb, opts);
  return { workbench_body: body, ekko_in: ekko, hermes_md: mdMirror, hermes_msgs: msgs, hermes_files: files, ekko_mirror: back };
}

function repairLoopback(cognitionDb) {
  const rows = cognitionDb.prepare("SELECT id FROM cognition_nodes WHERE source_agent='ekko' AND origin LIKE ?").all(`%${MIRROR_MARK}%`);
  cognitionDb.exec('BEGIN');
  try {
    const del = cognitionDb.prepare('DELETE FROM cognition_nodes WHERE id = ?');
    const delFts = cognitionDb.prepare('DELETE FROM cognition_nodes_fts WHERE id = ?');
    for (const r of rows) { del.run(r.id); delFts.run(r.id); }
    cognitionDb.exec('COMMIT');
  } catch (e) { cognitionDb.exec('ROLLBACK'); throw e; }
  return rows.length;
}

function purgeSensitive(cognitionDb) {
  const rows = cognitionDb.prepare('SELECT id, content, title FROM cognition_nodes').all()
    .filter((r) => looksSensitive(`${r.title || ''} ${r.content || ''}`));
  cognitionDb.exec('BEGIN');
  try {
    const del = cognitionDb.prepare('DELETE FROM cognition_nodes WHERE id = ?');
    const delFts = cognitionDb.prepare('DELETE FROM cognition_nodes_fts WHERE id = ?');
    for (const r of rows) { del.run(r.id); delFts.run(r.id); }
    cognitionDb.exec('COMMIT');
  } catch (e) { cognitionDb.exec('ROLLBACK'); throw e; }
  return rows.length;
}

// 早期版本按消息自增 id 入站（source_ref=数字、key=hermes.user.N），
// 与现在的 msg:<hash> 幂等键重复，属一次性迁移清理
function purgeLegacyHermes(cognitionDb) {
  const rows = cognitionDb.prepare(
    "SELECT id FROM cognition_nodes WHERE source_agent='hermes' AND source_ref NOT LIKE 'msg:%' AND source_ref NOT LIKE 'file:%'").all();
  cognitionDb.exec('BEGIN');
  try {
    const del = cognitionDb.prepare('DELETE FROM cognition_nodes WHERE id = ?');
    const delFts = cognitionDb.prepare('DELETE FROM cognition_nodes_fts WHERE id = ?');
    for (const r of rows) { del.run(r.id); delFts.run(r.id); }
    cognitionDb.exec('COMMIT');
  } catch (e) { cognitionDb.exec('ROLLBACK'); throw e; }
  return rows.length;
}

const argv = process.argv.slice(2);
const once = argv.includes('--once');
const searchArg = argv.find((a) => a.startsWith('--search='));
const intervalSec = Number(process.env.COGNITION_INTERVAL_SEC || 30);

async function main() {
  const cognitionDb = openDb(cfg.cognitionDb, { mutable: true });
  initCanonical(cognitionDb);
  const log = (m, o) => console.log(`[${new Date().toISOString()}] ${m}`, o === undefined ? '' : JSON.stringify(o));

  if (argv.includes('--purge-legacy')) {
    log('purge-legacy removed', purgeLegacyHermes(cognitionDb));
    cognitionDb.close();
    return;
  }
  if (argv.includes('--purge-sensitive')) {
    log('purge-sensitive removed', purgeSensitive(cognitionDb));
    cognitionDb.close();
    return;
  }
  if (argv.includes('--repair')) {
    log('repair removed', repairLoopback(cognitionDb));
    cognitionDb.close();
    return;
  }
  if (argv.includes('--print-hermes-md')) {
    // 只渲染不落盘：把将要写进 MEMORY.md 的结果打出来给用户过目
    const rows = cognitionDb.prepare(`
      SELECT * FROM cognition_nodes
      WHERE source_agent IN (${HERMES_FACING_SOURCES.map(() => '?').join(',')})
        AND status = 'active'
      ORDER BY updated_at DESC`).all(...HERMES_FACING_SOURCES);
    rows.sort((a, b) => (TYPE_RANK[a.type] ?? 9) - (TYPE_RANK[b.type] ?? 9));
    const limit = readMemoryCharLimit();
    const memoryFile = path.join(cfg.hermesMemDir, 'MEMORY.md');
    const existing = fs.existsSync(memoryFile) ? fs.readFileSync(memoryFile, 'utf8') : '';
    const own = stripBlock(existing);
    const totalCap = Math.floor(limit * 0.9);
    const room = Math.max(0, Math.min(Math.floor(totalCap * 0.5), totalCap - own.length - 2));
    log('preview', { limit, own_chars: own.length, block_budget: room, rows: rows.length });
    console.log('\n----- MEMORY.md 预览 -----');
    console.log(own);
    const willBlock = rows.length > 0 && room >= 120 ? renderSharedBlock(rows, room) : '';
    console.log('\n' + (willBlock || (rows.length === 0 ? '(没有 Ekko 侧记忆，不写共享块)' : '(预算不足，不写共享块)')));
    console.log('----- 共 ' + (own.length + willBlock.length) + ' 字符 / 上限 ' + limit + ' -----\n');
    cognitionDb.close();
    return;
  }
  if (searchArg) {
    const q = searchArg.slice('--search='.length);
    const rows = searchCognition(cognitionDb, q, 10);
    log(`search "${q}" hits ${rows.length}`);
    for (const r of rows) console.log(` - [${r.source_agent}] ${r.key} :: ${r.title}`);
    cognitionDb.close();
    return;
  }
  const prune = argv.includes('--prune-ekko');
  const step = async () => {
    try { log('sync', await tick(cognitionDb, { prune })); }
    catch (e) { log('sync error', { error: e.message }); }
  };
  await step();
  if (!once) setInterval(() => { void step(); }, Math.max(5, intervalSec) * 1000);
  else cognitionDb.close();
}
if (require.main === module) main().catch((e) => { console.error('fatal', e); process.exitCode = 1; });
// 全部纯函数都导出：入库后测试需要黑盒之外的入口，行为不变
module.exports = {
  cfg, CanonicalSchema, initCanonical, tick, searchCognition,
  syncWorkbenchBody, renderBodyContent, workbenchToken,
  syncEkkoNodes, mirrorCanonicalToHermes, syncHermesMessages, syncHermesMemoryFiles, mirrorCanonicalToEkko,
  repairLoopback, purgeSensitive, purgeLegacyHermes,
  renderSharedBlock, stripBlock, readMemoryCharLimit, upsertCanonical,
  ekkoNodeToCanonical, normalizeHermesContent, classifyChat, looksSensitive,
};