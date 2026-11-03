import tempfile
import unittest
from pathlib import Path
from trusted_auth import AuthStore, digest


class TrustedAuthTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.store=AuthStore(Path(self.tmp.name)/'auth.db')
        self.admin=self.store.create_account('Backpeng','fixture-password','admin')
        self.member=self.store.create_account('member','member-password')
        self.session=self.store.issue_session(self.admin['id'],0)
        self.actor=self.store.authenticate(self.session['token'])
    def tearDown(self):self.tmp.cleanup()

    def test_admin_persists_across_store_restart_and_token_is_hashed(self):
        self.assertIsNone(self.session['expires_at'])
        self.assertEqual(AuthStore(self.store.path).authenticate(self.session['token'])['id'],self.admin['id'])
        with self.store.connect() as db:
            self.assertEqual(db.execute('SELECT token_hash FROM devices').fetchone()[0],digest(self.session['token']))

    def test_permanent_trust_is_limited_to_ten_devices_and_revoke_releases_slot(self):
        sessions=[self.session]
        for index in range(9):
            sessions.append(self.store.issue_session(self.admin['id'],0,f'admin-{index}'))
        with self.assertRaisesRegex(ValueError,'永久信任设备已达到10台'):
            self.store.issue_session(self.admin['id'],0,'eleventh')
        self.store.revoke_device(self.actor,sessions[-1]['device_id'])
        replacement=self.store.issue_session(self.admin['id'],0,'replacement')
        self.assertIsNone(replacement['expires_at'])

    def test_temporary_devices_do_not_consume_permanent_trust_slots(self):
        member_sessions=[self.store.issue_session(self.member['id'],30,f'member-{index}') for index in range(11)]
        self.assertTrue(all(session['expires_at'] is not None for session in member_sessions))

    def test_members_expire_and_cannot_manage_other_devices(self):
        s=self.store.issue_session(self.member['id'],1)
        actor=self.store.authenticate(s['token'])
        with self.assertRaises(PermissionError):self.store.revoke_device(actor,self.actor['device_id'])
        with self.assertRaises(PermissionError):self.store.list_accounts(actor)
        with self.assertRaises(ValueError):self.store.issue_session(self.member['id'],-1)
        with self.store.connect() as db:db.execute('UPDATE devices SET expires_at=0 WHERE id=?',(s['device_id'],))
        self.assertIsNone(self.store.authenticate(s['token']))

    def test_pair_requires_secret_approval_and_is_one_use(self):
        pair=self.store.request_pair('new browser')
        self.assertEqual(self.store.poll_pair(pair['secret'])['status'],'pending')
        with self.assertRaises(ValueError):self.store.poll_pair(pair['code'])
        self.store.approve_pair(self.actor,pair['code'],self.member['id'],7)
        result=self.store.poll_pair(pair['secret'])
        self.assertEqual(self.store.authenticate(result['token'])['id'],self.member['id'])
        with self.assertRaises(ValueError):self.store.poll_pair(pair['secret'])

    def test_pair_expiry_member_denial_and_duplicate_approval(self):
        pair=self.store.request_pair('browser')
        member=self.store.authenticate(self.store.issue_session(self.member['id'],7)['token'])
        with self.assertRaises(PermissionError):self.store.approve_pair(member,pair['code'],self.admin['id'],7)
        self.store.approve_pair(self.actor,pair['code'],self.member['id'],7)
        with self.assertRaises(ValueError):self.store.approve_pair(self.actor,pair['code'],self.member['id'],7)
        with self.store.connect() as db:db.execute('UPDATE pair_requests SET expires_at=0 WHERE code=?',(pair['code'],))
        with self.assertRaises(ValueError):self.store.poll_pair(pair['secret'])

    def test_legacy_migration_preserves_password_and_cannot_resurrect_old_password(self):
        import sqlite3,base64,hashlib
        legacy=Path(self.tmp.name)/'legacy.db';salt=b'0123456789012345'
        encoded=base64.b64encode(hashlib.pbkdf2_hmac('sha256',b'old-password',salt,310000,dklen=32)).decode()
        with sqlite3.connect(legacy) as db:
            db.execute('CREATE TABLE users(id INTEGER,salt TEXT,password_hash TEXT)')
            db.execute('INSERT INTO users VALUES(1,?,?)',(base64.b64encode(salt).decode(),encoded))
        migrated=AuthStore(Path(self.tmp.name)/'migrated.db');migrated.migrate_legacy(legacy)
        self.assertEqual(migrated.verify_password('Backpeng','old-password')['role'],'admin')
        session=migrated.issue_session(1,0);actor=migrated.authenticate(session['token'])
        migrated.change_password(actor,'old-password','replacement-password')
        migrated.migrate_legacy(legacy)
        self.assertIsNone(migrated.verify_password('Backpeng','old-password'))

    def test_password_change_and_disable_revoke(self):
        self.store.change_password(self.actor,'fixture-password','new-password')
        self.assertIsNone(self.store.authenticate(self.session['token']))
        self.assertIsNotNone(self.store.verify_password('Backpeng','new-password'))
        fresh=self.store.issue_session(self.admin['id'],0)
        actor=self.store.authenticate(fresh['token'])
        member=self.store.issue_session(self.member['id'],30)
        self.store.disable_account(actor,self.member['id'])
        self.assertIsNone(self.store.authenticate(member['token']))
