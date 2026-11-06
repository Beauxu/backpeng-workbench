"""Persistent, revocable browser trust. No browser fingerprint is an authenticator."""
from __future__ import annotations
import base64
import hashlib
import hmac
import secrets
import sqlite3
import time
from pathlib import Path

PBKDF2_ROUNDS = 310_000
TRUST_DAYS = {0, 1, 7, 30}
MAX_PERMANENT_TRUSTED_DEVICES = 10
MAX_ACTIVE_DEVICES = 100


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def password_hash(password, salt):
    if not isinstance(password, str) or not 8 <= len(password) <= 200:
        raise ValueError('密码长度需要8–200位。')
    return base64.b64encode(hashlib.pbkdf2_hmac('sha256', password.encode(), salt, PBKDF2_ROUNDS, dklen=32)).decode()


class AuthStore:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        with self.connect() as db:
            db.executescript('''
CREATE TABLE IF NOT EXISTS accounts (
 id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL COLLATE NOCASE UNIQUE,
 salt TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','member')),
 status TEXT NOT NULL DEFAULT 'active', created_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS devices (
 id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES accounts(id), token_hash TEXT NOT NULL UNIQUE,
 device_label TEXT NOT NULL, user_agent TEXT NOT NULL, expires_at REAL, created_at REAL NOT NULL,
 last_seen REAL NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, trust_days INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS devices_user ON devices(user_id);
CREATE TABLE IF NOT EXISTS pair_requests (
 code TEXT PRIMARY KEY, secret_hash TEXT NOT NULL UNIQUE, label TEXT NOT NULL, user_agent TEXT NOT NULL,
 expires_at REAL NOT NULL, user_id INTEGER REFERENCES accounts(id), trust_days INTEGER, approved_by INTEGER,
 consumed INTEGER NOT NULL DEFAULT 0);
''')
        self.path.chmod(0o600)

    def connect(self):
        db = sqlite3.connect(self.path, timeout=8)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('PRAGMA busy_timeout=8000')
        # Switching journal mode needs a brief exclusive lock; when a sibling
        # request already put the file in WAL, fail soft instead of 500-ing the
        # whole request (this is what surfaced as "预览地址打不开").
        try:
            db.execute('PRAGMA journal_mode=WAL')
        except sqlite3.OperationalError:
            pass
        return db

    def migrate_legacy(self, legacy_db):
        legacy_db = Path(legacy_db)
        if not legacy_db.exists():
            return
        with sqlite3.connect(legacy_db.as_uri() + '?mode=ro', uri=True) as old:
            old.row_factory = sqlite3.Row
            try:
                user = old.execute('SELECT salt,password_hash FROM users WHERE id=1').fetchone()
            except sqlite3.OperationalError:
                return
        if user:
            with self.connect() as db:
                if not db.execute('SELECT 1 FROM accounts LIMIT 1').fetchone():
                    db.execute('INSERT INTO accounts(id,username,salt,password_hash,role,created_at) VALUES(1,?,?,?,?,?)',
                               ('Backpeng', user['salt'], user['password_hash'], 'admin', time.time()))

    def has_accounts(self):
        with self.connect() as db:
            return bool(db.execute('SELECT 1 FROM accounts LIMIT 1').fetchone())

    def create_account(self, username, password, role='member'):
        username = str(username).strip()
        if not 2 <= len(username) <= 40 or not all(c.isalnum() or c in '._-' for c in username):
            raise ValueError('账号需要2–40位字母、数字、点、下划线或短横线。')
        if role not in ('admin', 'member'):
            raise ValueError('账号角色无效。')
        salt = secrets.token_bytes(16)
        encoded = password_hash(password, salt)
        with self.connect() as db:
            try:
                uid = db.execute('INSERT INTO accounts(username,salt,password_hash,role,created_at) VALUES(?,?,?,?,?)',
                                 (username, base64.b64encode(salt).decode(), encoded, role, time.time())).lastrowid
            except sqlite3.IntegrityError as exc:
                raise ValueError('账号已存在。') from exc
        return {'id': uid, 'username': username, 'role': role, 'status': 'active'}

    def verify_password(self, username, password):
        with self.connect() as db:
            row = db.execute('SELECT * FROM accounts WHERE username=? COLLATE NOCASE', (str(username).strip(),)).fetchone()
        # Same expensive operation even for an unknown name.
        salt = base64.b64decode(row['salt']) if row else bytes(16)
        if not isinstance(password, str) or len(password) > 200:
            return None
        actual = base64.b64encode(hashlib.pbkdf2_hmac('sha256', password.encode(), salt, PBKDF2_ROUNDS, dklen=32)).decode()
        if not row or not hmac.compare_digest(actual, row['password_hash']) or row['status'] != 'active':
            return None
        return {k: row[k] for k in ('id', 'username', 'role', 'status')}

    def _issue(self, db, uid, days, label, ua):
        row = db.execute('SELECT * FROM accounts WHERE id=? AND status=?', (int(uid), 'active')).fetchone()
        if not row:
            raise ValueError('账号不存在或已禁用。')
        try:
            days = int(days)
        except (ValueError, TypeError):
            raise ValueError('请选择有效的信任时间。')
        if row['role'] != 'admin' and days not in TRUST_DAYS:
            raise ValueError('请选择仅本次、1天、7天或30天。')
        days = -1 if row['role'] == 'admin' else days
        now = time.time()
        expiry = None if days == -1 else now + (days * 86400 if days else 8 * 3600)
        token = secrets.token_urlsafe(32)
        device_id = secrets.token_hex(16)
        db.execute('DELETE FROM devices WHERE revoked=1 OR (expires_at IS NOT NULL AND expires_at<?)', (now,))
        if days == -1 and db.execute(
            'SELECT COUNT(*) FROM devices WHERE user_id=? AND revoked=0 AND expires_at IS NULL', (uid,)
        ).fetchone()[0] >= MAX_PERMANENT_TRUSTED_DEVICES:
            raise ValueError('永久信任设备已达到10台，请先撤销旧设备。')
        if db.execute('SELECT COUNT(*) FROM devices WHERE user_id=?', (uid,)).fetchone()[0] >= MAX_ACTIVE_DEVICES:
            raise ValueError('可信浏览器已达到100个，请先撤销旧设备。')
        db.execute('INSERT INTO devices VALUES(?,?,?,?,?,?,?,?,?,?)',
                   (device_id, uid, digest(token), str(label or '未命名浏览器')[:80], str(ua)[:400], expiry, now, now, 0, days))
        return {'token': token, 'device_id': device_id, 'expires_at': expiry, 'trust_days': days,
                'user': {'id': row['id'], 'username': row['username'], 'role': row['role'], 'device_id': device_id,
                         'device_label': str(label or '未命名浏览器')[:80], 'expires_at': expiry}}

    def issue_session(self, user_id, trust_days, label='', user_agent=''):
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            return self._issue(db, user_id, trust_days, label, user_agent)

    def authenticate(self, token):
        if not isinstance(token, str) or not 20 <= len(token) <= 200:
            return None
        now = time.time()
        with self.connect() as db:
            row = db.execute('''SELECT a.id,a.username,a.role,d.id AS device_id,d.device_label,d.expires_at,d.last_seen
FROM devices d JOIN accounts a ON a.id=d.user_id
WHERE d.token_hash=? AND d.revoked=0 AND a.status='active' AND (d.expires_at IS NULL OR d.expires_at>?)''',
                             (digest(token), now)).fetchone()
            if not row:
                return None
            if now - row['last_seen'] > 60:
                try:
                    db.execute('UPDATE devices SET last_seen=? WHERE id=?', (now, row['device_id']))
                except sqlite3.OperationalError:
                    pass  # bookkeeping only; never fail an authenticated request for it
            return dict(row)

    def revoke_token(self, token):
        with self.connect() as db:
            db.execute('UPDATE devices SET revoked=1 WHERE token_hash=?', (digest(token),))

    def require_admin(self, actor):
        with self.connect() as db:
            row = db.execute('SELECT role,status FROM accounts WHERE id=?', (actor['id'],)).fetchone()
        if not row or row['role'] != 'admin' or row['status'] != 'active':
            raise PermissionError('需要管理员权限。')

    def list_devices(self, actor):
        with self.connect() as db:
            rows = db.execute('''SELECT d.id,a.username,d.device_label,d.user_agent,d.expires_at,d.created_at,d.last_seen,d.user_id
FROM devices d JOIN accounts a ON a.id=d.user_id WHERE d.revoked=0
AND (d.expires_at IS NULL OR d.expires_at>?) AND (d.user_id=? OR ?='admin') ORDER BY d.created_at DESC''',
                              (time.time(), actor['id'], actor['role'])).fetchall()
        return [{**dict(r), 'current': r['id'] == actor['device_id']} for r in rows]

    def _device_permission(self, db, actor, device_id):
        row = db.execute('SELECT * FROM devices WHERE id=?', (device_id,)).fetchone()
        if not row or (row['user_id'] != actor['id'] and actor['role'] != 'admin'):
            raise PermissionError('无权管理该设备。')

    def revoke_device(self, actor, device_id):
        with self.connect() as db:
            self._device_permission(db, actor, device_id)
            db.execute('UPDATE devices SET revoked=1 WHERE id=?', (device_id,))

    def rename_device(self, actor, device_id, label):
        if not isinstance(label, str) or not 1 <= len(label.strip()) <= 80:
            raise ValueError('设备名称需要1–80个字符。')
        with self.connect() as db:
            self._device_permission(db, actor, device_id)
            db.execute('UPDATE devices SET device_label=? WHERE id=?', (label.strip(), device_id))

    def list_accounts(self, actor):
        self.require_admin(actor)
        with self.connect() as db:
            return [dict(r) for r in db.execute('SELECT id,username,role,status,created_at FROM accounts ORDER BY id')]

    def disable_account(self, actor, uid):
        self.require_admin(actor)
        uid = int(uid)
        if uid == actor['id'] or uid == 1:
            raise ValueError('不能禁用当前账号或初始管理员。')
        with self.connect() as db:
            if not db.execute('SELECT 1 FROM accounts WHERE id=?', (uid,)).fetchone():
                raise ValueError('账号不存在。')
            db.execute("UPDATE accounts SET status='disabled' WHERE id=?", (uid,))
            db.execute('UPDATE devices SET revoked=1 WHERE user_id=?', (uid,))
            db.execute('DELETE FROM pair_requests WHERE user_id=?', (uid,))

    def change_password(self, actor, current, new):
        if not self.verify_password(actor['username'], current):
            raise ValueError('当前密码不正确。')
        salt = secrets.token_bytes(16)
        encoded = password_hash(new, salt)
        with self.connect() as db:
            db.execute('UPDATE accounts SET salt=?,password_hash=? WHERE id=?', (base64.b64encode(salt).decode(), encoded, actor['id']))
            db.execute('UPDATE devices SET revoked=1 WHERE user_id=?', (actor['id'],))
            db.execute('DELETE FROM pair_requests WHERE user_id=? OR approved_by=?', (actor['id'], actor['id']))

    def request_pair(self, label='', user_agent=''):
        now = time.time(); secret = secrets.token_urlsafe(32)
        code = secrets.token_hex(5).upper()
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            db.execute('DELETE FROM pair_requests WHERE expires_at<? OR consumed=1', (now,))
            if db.execute('SELECT COUNT(*) FROM pair_requests').fetchone()[0] >= 128:
                raise ValueError('当前授权请求较多，请稍后重试。')
            db.execute('INSERT INTO pair_requests(code,secret_hash,label,user_agent,expires_at) VALUES(?,?,?,?,?)',
                       (code, digest(secret), str(label)[:80], str(user_agent)[:400], now + 300))
        return {'code': code, 'secret': secret, 'expires_at': now + 300}

    def approve_pair(self, actor, code, user_id, trust_days):
        self.require_admin(actor)
        user_id=int(user_id);trust_days=int(trust_days)
        if trust_days not in TRUST_DAYS:
            raise ValueError('信任时间无效。')
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            user=db.execute("SELECT id FROM accounts WHERE id=? AND status='active'", (user_id,)).fetchone()
            if not user:raise ValueError('账号不存在或已禁用。')
            row=db.execute('SELECT * FROM pair_requests WHERE code=? AND expires_at>? AND consumed=0 AND user_id IS NULL',
                           (str(code).strip().upper(),time.time())).fetchone()
            if not row:raise ValueError('授权码无效、已批准或已过期。')
            db.execute('UPDATE pair_requests SET user_id=?,trust_days=?,approved_by=? WHERE code=?', (user_id,trust_days,actor['id'],row['code']))

    def poll_pair(self, secret):
        if not isinstance(secret,str) or len(secret)>200:raise ValueError('授权请求无效。')
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row=db.execute('SELECT * FROM pair_requests WHERE secret_hash=? AND expires_at>? AND consumed=0',(digest(secret),time.time())).fetchone()
            if not row:raise ValueError('授权请求无效或已过期。')
            if row['user_id'] is None:return {'status':'pending'}
            approver=db.execute("SELECT 1 FROM accounts WHERE id=? AND status='active' AND role='admin'",(row['approved_by'],)).fetchone()
            if not approver:raise ValueError('授权已失效。')
            session=self._issue(db,row['user_id'],row['trust_days'],row['label'],row['user_agent'])
            db.execute('UPDATE pair_requests SET consumed=1 WHERE code=?',(row['code'],))
            return {'status':'approved',**session}
