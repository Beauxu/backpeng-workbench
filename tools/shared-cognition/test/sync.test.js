'use strict';
// 共享认知同步器测试：不起服务、不碰真库，每个用例用独立临时目录。
// 运行：node --experimental-sqlite --test tools/shared-cognition/test/
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'cognition-test-'));
const EKKO_DB = path.join(ROOT, 'ekko.db');
const HERMES_DB = path.join(ROOT, 'state.db');
const HERMES_MEM = path.join(ROOT, 'hermes-home', 'memories');
const HOME_DIR = path.join(ROOT, 'hermes-home');
const COGNITION_DB = path.join(ROOT, 'shared-cognition.db');

process.env.COGNITION_EKKO_DB = EKKO_DB;
process.env.COGNITION_HERMES_STATE_DB = HERMES_DB;
process.env.COGNITION_HERMES_MEM_DIR = HERMES_MEM;
process.env.COGNITION_DB = COGNITION_DB;
process.env.COGNITION_PROFILE = 'default';

const sc = require('../sync.js');

// ---- fixtures -------------------------------------------------------------

const EKKO_SCHEMA = `
CREATE TABLE memory_nodes (
  id TEXT PRIMARY KEY, profile_id TEXT, domain TEXT, category_path_json TEXT,
  category_path_text TEXT, type TEXT, key TEXT, revision INTEGER, value_json TEXT,
  title TEXT, content TEXT, status TEXT, confidence REAL, importance REAL,
  tags_json TEXT, entities_json TEXT, scope_type TEXT, scope_namespace TEXT,
  scope_id TEXT, origin_json TEXT, created_at TEXT, updated_at TEXT
);`;

function freshEkko() {
  const db = new DatabaseSync(EKKO_DB);
  db.exec('PRAGMA journal_mode=WAL');
  db.exec('DROP TABLE IF EXISTS memory_nodes');
  db.exec(EKKO_SCHEMA);
  return db;
}

function insertEkkoNode(db, node) {
  db.prepare(`INSERT INTO memory_nodes (id,profile_id,domain,category_path_json,category_path_text,type,key,revision,value_json,title,content,status,confidence,importance,tags_json,entities_json,scope_type,scope_namespace,scope_id,origin_json,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    node.id, 'default', 'custom', '["custom"]', 'custom', node.type || 'fact', node.key,
    node.revision || 1, JSON.stringify(node.content), node.title, node.content,
    node.status || 'active', 0.9, 0.5, node.tags_json || '[]', node.entities_json || '[]',
    'profile', '', '', node.origin_json || '', node.created_at || '2026-11-05T00:00:00Z',
    node.updated_at || '2026-11-05T00:00:00Z',
  );
}

function freshHermesDb() {
  const db = new DatabaseSync(HERMES_DB);
  db.exec('PRAGMA journal_mode=WAL');
  db.exec('DROP TABLE IF EXISTS messages');
  db.exec('CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, role TEXT, content TEXT, timestamp TEXT)');
  return db;
}

function freshCognition() {
  // 每个用例都要从干净的 canonical 起步：memories 目录留着上一轮的 MEMORY.md
  // 会被 syncHermesMemoryFiles 当作新事实读进来，污染断言
  if (fs.existsSync(HERMES_MEM)) fs.rmSync(HERMES_MEM, { recursive: true, force: true });
  fs.mkdirSync(HERMES_MEM, { recursive: true });
  if (fs.existsSync(COGNITION_DB)) fs.rmSync(COGNITION_DB);
  const db = new DatabaseSync(COGNITION_DB);
  db.exec('PRAGMA journal_mode=WAL');
  sc.initCanonical(db);
  return db;
}

before(() => {
  fs.mkdirSync(HERMES_MEM, { recursive: true });
  fs.writeFileSync(path.join(HOME_DIR, 'config.yaml'), 'memory_char_limit: 2200\n', 'utf8');
});

after(() => {
  fs.rmSync(ROOT, { recursive: true, force: true });
});

// ---- 用例 -----------------------------------------------------------------

test('initCanonical 建表并启用 trigram FTS', () => {
  const db = freshCognition();
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view')").all().map((r) => r.name);
  assert.ok(names.includes('cognition_nodes'));
  assert.ok(names.includes('cognition_sync_state'));
  const ftsSql = db.prepare("SELECT sql FROM sqlite_master WHERE name='cognition_nodes_fts'").get().sql;
  assert.match(ftsSql, /trigram/i);
  db.close();
});

test('Ekko → canonical：入库、跳过镜像行、跳过敏感内容', async () => {
  const db = freshCognition();
  const ekko = freshEkko();
  insertEkkoNode(ekko, { id: 'n1', key: 'user.lang', title: '语言', content: '用户偏好中文回复' });
  insertEkkoNode(ekko, { id: 'n2', key: 'mirror.row', title: '镜像', content: '来自 hermes',
    origin_json: JSON.stringify({ host: 'shared-cognition', source_agent: 'hermes' }) });
  insertEkkoNode(ekko, { id: 'n3', key: 'secret.row', title: '密码', content: 'password: hunter2xxxx' });
  ekko.close();

  const stat = await sc.tick(db, {});
  assert.equal(stat.ekko_in.read, 3);
  assert.equal(stat.ekko_in.inserted, 1);
  assert.equal(stat.ekko_in.skipped_mirror, 1);
  assert.equal(stat.ekko_in.skipped_sensitive, 1);

  const rows = db.prepare('SELECT * FROM cognition_nodes').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].key, 'user.lang');
  assert.equal(rows[0].source_agent, 'ekko');
  assert.equal(rows[0].source_ref, 'default::user.lang');
  db.close();
});

test('同一 key 多版本只保留最新一条，且重复 tick 幂等', async () => {
  const db = freshCognition();
  const ekko = freshEkko();
  insertEkkoNode(ekko, { id: 'a1', key: 'goal', title: '目标', content: '旧', updated_at: '2026-11-01T00:00:00Z' });
  insertEkkoNode(ekko, { id: 'a2', key: 'goal', title: '目标', content: '新', revision: 2, updated_at: '2026-11-05T00:00:00Z' });
  ekko.close();

  await sc.tick(db, {});
  const rows = db.prepare("SELECT content, id FROM cognition_nodes WHERE key='goal'").all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].content, '新');

  const second = await sc.tick(db, {});
  assert.equal(second.ekko_in.inserted, 0);
  assert.equal(second.ekko_in.updated, 0);
  db.close();
});

test('canonical → MEMORY.md：写托管区块、保留用户内容、二次不重写', async () => {
  const db = freshCognition();
  const ekko = freshEkko();
  insertEkkoNode(ekko, { id: 'n1', key: 'user.lang', title: '语言', content: '用户偏好中文回复' });
  ekko.close();
  sc.syncEkkoNodes(db);

  const memoryFile = path.join(HERMES_MEM, 'MEMORY.md');
  fs.writeFileSync(memoryFile, '# 我的记忆\n\n- 用户在杭州\n', 'utf8');

  const first = (await sc.tick(db, {})).hermes_md;
  assert.equal(first.wrote, true);
  assert.equal(first.removed_legacy, 0);

  const text = fs.readFileSync(memoryFile, 'utf8');
  assert.ok(text.includes('用户在杭州'), '用户自有内容不能被抹掉');
  assert.ok(text.includes('<!-- shared-cognition:begin -->'));
  assert.ok(text.includes('用户偏好中文回复'));
  assert.ok(text.indexOf('用户在杭州') < text.indexOf('<!-- shared-cognition:begin -->'), '共享块要追加在用户内容之后');

  const again = (await sc.tick(db, {})).hermes_md;
  assert.equal(again.wrote, false, '内容没变就不该重写文件');
  db.close();
});

test('预算不足时整个共享块撤掉，用户记忆优先', async () => {
  const db = freshCognition();
  const ekko = freshEkko();
  insertEkkoNode(ekko, { id: 'n1', key: 'user.lang', title: '语言', content: '用户偏好中文回复' });
  ekko.close();
  sc.syncEkkoNodes(db);

  // 用户自己就写满了整个预算
  const memoryFile = path.join(HERMES_MEM, 'MEMORY.md');
  fs.writeFileSync(memoryFile, 'x'.repeat(2100), 'utf8');
  const stat = (await sc.tick(db, {})).hermes_md;
  assert.equal(stat.block, 0);
  assert.ok(stat.chars < 2200);
  assert.ok(!fs.readFileSync(memoryFile, 'utf8').includes('shared-cognition:begin'));
  db.close();
});

test('Hermes 消息 → canonical：按内容 hash 去重、无记忆信号标 chat、敏感跳过', () => {
  const db = freshCognition();
  const hermes = freshHermesDb();
  const ins = hermes.prepare('INSERT INTO messages (session_id, role, content, timestamp) VALUES (?,?,?,?)');
  ins.run('s1', 'user', '以后请默认用中文回复我', '2026-11-05T01:00:00Z');
  ins.run('s2', 'user', '以后请默认用中文回复我', '2026-11-05T02:00:00Z'); // 同内容，另一会话
  ins.run('s1', 'user', '今天天气不错啊兄弟', '2026-11-05T03:00:00Z');
  ins.run('s1', 'user', 'token: abcdefghijkl', '2026-11-05T04:00:00Z');
  ins.run('s1', 'assistant', '这条是助手的话，不入库', '2026-11-05T05:00:00Z');
  hermes.close();

  const stat = sc.syncHermesMessages(db);
  assert.equal(stat.read, 4, '只读 role=user');
  assert.equal(stat.inserted, 2, '去重后两条：一条 fact、一条 chat');
  assert.equal(stat.skipped, 2, '敏感 1 条 + 重复 1 条');

  const rows = db.prepare("SELECT type, content FROM cognition_nodes WHERE source_agent='hermes' ORDER BY type").all();
  const byType = Object.fromEntries(rows.map((r) => [r.type, r.content]));
  assert.equal(byType.fact, '以后请默认用中文回复我');
  assert.equal(byType.chat, '今天天气不错啊兄弟');
  db.close();
});

test('canonical → Ekko 镜像：只镜像 hermes 的非 chat 行，origin 带标记', async () => {
  const db = freshCognition();
  const hermes = freshHermesDb();
  const ins = hermes.prepare('INSERT INTO messages (session_id, role, content, timestamp) VALUES (?,?,?,?)');
  ins.run('s1', 'user', '以后请默认用中文回复我', '2026-11-05T01:00:00Z');
  ins.run('s1', 'user', '今天天气不错啊兄弟', '2026-11-05T03:00:00Z');
  hermes.close();
  sc.syncHermesMessages(db);

  const ekko = freshEkko();
  ekko.close();
  const stat = (await sc.tick(db, {})).ekko_mirror;
  assert.equal(stat.inserted, 1);

  const mirror = new DatabaseSync(EKKO_DB);
  const rows = mirror.prepare('SELECT key, origin_json FROM memory_nodes').all();
  assert.equal(rows.length, 1);
  assert.match(rows[0].key, /^hermes\.msg\./);
  assert.match(rows[0].origin_json, /shared-cognition/);
  mirror.close();

  // prune 只删我们自己写的镜像行
  const again = await sc.tick(db, { prune: true });
  assert.equal(again.ekko_mirror.inserted, 0);
  db.close();
});

test('--prune-ekko 会清掉不再需要的镜像行', () => {
  const db = freshCognition();
  const ekko = freshEkko();
  insertEkkoNode(ekko, { id: 'stale', key: 'hermes.msg.old', title: '旧', content: 'x',
    origin_json: JSON.stringify({ host: 'shared-cognition', source_agent: 'hermes', source_ref: 'msg:old' }) });
  ekko.close();

  const res = sc.mirrorCanonicalToEkko(db, { prune: true });
  assert.equal(res.pruned, 1);
  const check = new DatabaseSync(EKKO_DB);
  assert.equal(check.prepare('SELECT COUNT(*) AS n FROM memory_nodes').get().n, 0);
  check.close();
  db.close();
});

test('repairLoopback 清掉误入 canonical 的镜像行', () => {
  const db = freshCognition();
  const ekko = freshEkko();
  insertEkkoNode(ekko, { id: 'n1', key: 'user.lang', title: '语言', content: '用户偏好中文回复' });
  insertEkkoNode(ekko, { id: 'n2', key: 'mirror.row', title: '镜像', content: '来自 hermes',
    origin_json: JSON.stringify({ host: 'shared-cognition' }) });
  ekko.close();
  sc.syncEkkoNodes(db); // 正常路径会跳过镜像行

  // 手工塞一条回环行，模拟早期版本留下的脏数据
  db.prepare(`INSERT INTO cognition_nodes (id,key,type,title,content,tags,entities,origin,scope,source_agent,status,revision,source_ref,source_updated_at,created_at,updated_at)
    VALUES ('dirty','x','fact','脏','脏','','','{"host":"shared-cognition"}','profile','ekko','active',1,'dirty','2026-11-05T00:00:00Z','2026-11-05T00:00:00Z','2026-11-05T00:00:00Z')`).run();

  assert.equal(sc.repairLoopback(db), 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cognition_nodes WHERE id='dirty'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cognition_nodes").get().n, 1);
  db.close();
});

test('中文检索：3 字以内靠 LIKE 兜底，3 字以上走 trigram', () => {
  const db = freshCognition();
  const ekko = freshEkko();
  insertEkkoNode(ekko, { id: 'n1', key: 'user.lang', title: '语言', content: '用户偏好中文回复' });
  insertEkkoNode(ekko, { id: 'n2', key: 'user.city', title: '城市', content: '常住在杭州余杭区' });
  ekko.close();
  sc.syncEkkoNodes(db);

  assert.equal(sc.searchCognition(db, '语言').length, 1, '2 字词走 LIKE');
  assert.ok(sc.searchCognition(db, '中文回复').length >= 1, '4 字词走 FTS');
  assert.equal(sc.searchCognition(db, '不存在的词').length, 0);
  db.close();
});

test('legacy ekko-*.md 挪到备份目录而不是删除', () => {
  const db = freshCognition();
  sc.initCanonical(db);
  fs.writeFileSync(path.join(HERMES_MEM, 'ekko-memory.md'), '# 旧方案\n内容', 'utf8');
  const stat = sc.mirrorCanonicalToHermes(db);
  assert.equal(stat.removed_legacy, 1);
  assert.ok(!fs.existsSync(path.join(HERMES_MEM, 'ekko-memory.md')));
  assert.ok(fs.existsSync(path.join(HERMES_MEM, '.sc-legacy-backup', 'ekko-memory.md')));
  db.close();
});

test('Hermes 正在写（新鲜锁）时跳过本轮，不抢写', () => {
  const db = freshCognition();
  const memoryFile = path.join(HERMES_MEM, 'MEMORY.md');
  fs.writeFileSync(memoryFile, '# 用户记忆\n', 'utf8');
  fs.writeFileSync(`${memoryFile}.lock`, 'busy', 'utf8');
  try {
    const stat = sc.mirrorCanonicalToHermes(db);
    assert.equal(stat.wrote, false);
    assert.equal(stat.skipped, 'locked');
    assert.equal(fs.readFileSync(memoryFile, 'utf8'), '# 用户记忆\n');
  } finally {
    fs.rmSync(`${memoryFile}.lock`, { force: true });
    db.close();
  }
});
// ---- 工作台（身体）---------------------------------------------------------

const http = require('node:http');

const BODY = {
  body: {
    modules: [
      { id: 'learner', name: '学习者', version: '0.1.0' },
      { id: 'worker', name: '工作者', version: '0.1.0' },
    ],
    modules_total: 2,
    identities: [{ id: 1, name: '学习者' }, { id: 2, name: '工作者' }],
    identities_total: 2,
    scale: { identities: 2, open_tasks: 2, done_tasks: 5, overdue_tasks: 0 },
  },
  rhythm: { active_hours_local: [9, 20], utc_offset_hours: 8, busiest_events: ['task.created'], sample_events: 12 },
  taboos: ['/data', '/.preview'],
  digest: 'aaaabbbbccccdddd',
  summary: '2 个待办 / 5 已完成（逾期 0）；模块 2 个（学习者,工作者）；身份 2 个（学习者,工作者）',
};

let serveBody = BODY;
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.headers.authorization !== 'Bearer test-token') {
    res.statusCode = 401;
    res.end(JSON.stringify({ error: 'control token required' }));
    return;
  }
  res.end(JSON.stringify({ result: serveBody }));
});

function withWorkbench(fn) {
  return async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const saved = { url: sc.cfg.workbenchUrl, token: sc.cfg.workbenchToken, file: sc.cfg.workbenchTokenFile };
    sc.cfg.workbenchUrl = `http://127.0.0.1:${port}`;
    sc.cfg.workbenchToken = 'test-token';
    sc.cfg.workbenchTokenFile = '/nonexistent';
    try {
      await fn();
    } finally {
      sc.cfg.workbenchUrl = saved.url;
      sc.cfg.workbenchToken = saved.token;
      sc.cfg.workbenchTokenFile = saved.file;
      serveBody = BODY;
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

test('工作台身体：写进 canonical，并镜像进 Ekko 与 MEMORY.md', withWorkbench(async () => {
  const db = freshCognition();
  const ekko = freshEkko();
  ekko.close();

  const stat = await sc.tick(db, {});
  assert.equal(stat.workbench_body.inserted, 1);

  const row = db.prepare("SELECT * FROM cognition_nodes WHERE source_agent='workbench'").get();
  assert.equal(row.key, 'workbench.body');
  assert.equal(row.type, 'fact');
  assert.match(row.content, /aaaabbbbccccdddd/);
  assert.match(row.content, /模块 2 个：学习者 0\.1\.0、工作者 0\.1\.0/);
  assert.match(row.content, /禁忌目录：\/data、\/\.preview/);

  const mirror = new DatabaseSync(EKKO_DB);
  const mirrored = mirror.prepare("SELECT key, origin_json FROM memory_nodes WHERE key='workbench.body'").get();
  assert.ok(mirrored, '身体要出现在 Ekko 记忆里');
  assert.match(mirrored.origin_json, /shared-cognition/);
  mirror.close();

  const mem = fs.readFileSync(path.join(HERMES_MEM, 'MEMORY.md'), 'utf8');
  assert.match(mem, /共享认知（Ekko 与工作台自动同步/);
  assert.match(mem, /工作台身体|模块 2 个/);
  db.close();
}));

test('工作台身体：digest 不变就不重写，变了就地更新不新增', withWorkbench(async () => {
  const db = freshCognition();
  const ekko = freshEkko();
  ekko.close();

  await sc.tick(db, {});
  const again = await sc.tick(db, {});
  assert.equal(again.workbench_body.unchanged, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cognition_nodes WHERE source_agent='workbench'").get().n, 1);

  serveBody = { ...BODY, digest: 'eeeeffff00001111', summary: '3 个待办 / 5 已完成（逾期 1）' };
  const changed = await sc.tick(db, {});
  assert.equal(changed.workbench_body.updated, 1);
  const rows = db.prepare("SELECT content FROM cognition_nodes WHERE source_agent='workbench'").all();
  assert.equal(rows.length, 1, '同一 source_ref 只保留一行');
  assert.match(rows[0].content, /eeeeffff00001111/);
  db.close();
}));

test('工作台身体：没 token 时静默跳过，不影响其他通路', withWorkbench(async () => {
  const db = freshCognition();
  const ekko = freshEkko();
  insertEkkoNode(ekko, { id: 'n1', key: 'user.lang', title: '语言', content: '用户偏好中文回复' });
  ekko.close();

  const saved = sc.cfg.workbenchToken;
  sc.cfg.workbenchToken = '';
  try {
    const stat = await sc.tick(db, {});
    assert.equal(stat.workbench_body.skipped, 'no_token');
    assert.equal(stat.ekko_in.inserted, 1, '其他通路照常');
  } finally {
    sc.cfg.workbenchToken = saved;
    db.close();
  }
}));

test('工作台身体：连不上只记一条 skipped，不抛异常', withWorkbench(async () => {
  const db = freshCognition();
  const saved = sc.cfg.workbenchUrl;
  sc.cfg.workbenchUrl = 'http://127.0.0.1:1';
  try {
    const stat = await sc.tick(db, {});
    assert.equal(stat.workbench_body.skipped, 'unreachable');
    assert.ok(stat.workbench_body.error);
  } finally {
    sc.cfg.workbenchUrl = saved;
    db.close();
  }
}));

test('工作台身体：含凭证的画像整条拒收', withWorkbench(async () => {
  const db = freshCognition();
  serveBody = { ...BODY, digest: '9999888877776666', taboos: ['password: hunter2xxxx'] };
  const stat = await sc.tick(db, {});
  assert.equal(stat.workbench_body.skipped, 'sensitive');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cognition_nodes WHERE source_agent='workbench'").get().n, 0);
  db.close();
}));
