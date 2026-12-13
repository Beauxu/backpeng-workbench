"""邮箱服务改进的单元测试：批量取头、HTML 正文、回复头、已发送识别、翻译解析。"""
import base64
import unittest
from unittest import mock

from services import mail


ACCOUNT = {
    "id": 7,
    "name": "测试邮箱",
    "username": "me@example.com",
    "imap_host": "imap.example.com",
    "imap_port": 993,
    "smtp_host": "smtp.example.com",
    "smtp_port": 465,
}


class FakeIMAP:
    def __init__(self, headers=None, raw=None, folders=None):
        self.headers = headers or {}
        self.raw = raw or b""
        self.folders = folders or []
        self.fetch_calls = []
        self.selected = None

    def select(self, name, readonly=False):
        self.selected = name
        return "OK", [b"1"]

    def search(self, charset, criteria):
        return "OK", [b" ".join(self.headers.keys())]

    def fetch(self, ids, query):
        self.fetch_calls.append((ids, query))
        probe = query.encode() if isinstance(query, str) else query
        if b"RFC822" in probe:
            return "OK", [(b"1 (RFC822 " + str(len(self.raw)).encode() + b")", self.raw)]
        rows = []
        for uid in ids.split(b","):
            raw = self.headers.get(uid, b"")
            if not raw:
                continue
            meta = b"1 (UID " + uid + b" FLAGS (\\Seen) BODY[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID)] {" + str(len(raw)).encode() + b"}\r\n"
            rows.append((meta, raw))
        return "OK", rows

    def uid(self, command, *args):
        if command == "search":
            return self.search(None, "ALL")
        if command == "fetch":
            return self.fetch(args[0], args[1])
        if command == "store":
            return "OK", [b"1"]
        return "OK", []

    def list(self):
        return "OK", self.folders

    def logout(self):
        return "BYE", [b"logout"]


class FakeSMTP:
    def __init__(self):
        self.login_args = None
        self.message = None

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def login(self, username, password):
        self.login_args = (username, password)

    def send_message(self, message):
        self.message = message


class MailImprovementsTest(unittest.TestCase):
    def test_html_to_text_removes_script_and_keeps_blocks(self):
        text = mail.html_to_text("<style>bad</style><p>Hello <b>world</b></p><br>Second &amp; last")
        self.assertIn("Hello world", text)
        self.assertIn("Second & last", text)
        self.assertNotIn("bad", text)

    def test_fetch_inbox_batches_headers_and_reads_flags(self):
        headers = {
            b"1": b"From: A <a@example.com>\r\nSubject: One\r\nDate: Wed, 02 Dec 2026 10:00:00 +0000\r\n\r\n",
            b"2": b"From: B <b@example.com>\r\nSubject: Two\r\nDate: Wed, 02 Dec 2026 11:00:00 +0000\r\n\r\n",
        }
        fake = FakeIMAP(headers=headers)
        with mock.patch.object(mail, "_open_imap", return_value=fake):
            items = mail.fetch_inbox(ACCOUNT, "pw", limit=2)
        self.assertEqual([item["uid"] for item in items], ["2", "1"])
        self.assertEqual(len(fake.fetch_calls), 1)
        self.assertEqual(fake.fetch_calls[0][0], b"2,1")
        self.assertTrue(all(item["seen"] for item in items))

    def test_fetch_message_extracts_html_text_for_translation(self):
        raw = (
            b"From: A <a@example.com>\r\n"
            b"Subject: HTML only\r\n"
            b"Date: Wed, 02 Dec 2026 10:00:00 +0000\r\n"
            b"Message-ID: <abc@example.com>\r\n"
            b"Content-Type: text/html; charset=utf-8\r\n\r\n"
            b"<html><body><p>Hello <b>there</b></p><script>bad()</script></body></html>"
        )
        fake = FakeIMAP(raw=raw)
        with mock.patch.object(mail, "_open_imap", return_value=fake):
            message = mail.fetch_message(ACCOUNT, "pw", "1")
        self.assertEqual(message["message_id"], "<abc@example.com>")
        self.assertIn("Hello there", message["body"])
        self.assertNotIn("bad()", message["body"])
        self.assertTrue(message["body_from_html"])

    def test_build_message_keeps_reply_headers_and_bcc(self):
        message = mail.build_message(
            ACCOUNT, "to@example.com", "Re: Hi", "body",
            cc="cc@example.com", bcc="bcc@example.com",
            in_reply_to="<1@example.com>", references="<0@example.com> <1@example.com>",
        )
        self.assertEqual(message["Cc"], "cc@example.com")
        self.assertEqual(message["Bcc"], "bcc@example.com")
        self.assertEqual(message["In-Reply-To"], "<1@example.com>")
        self.assertIn("<0@example.com>", message["References"])

    def test_build_message_attachment_base64(self):
        message = mail.build_message(
            ACCOUNT, "to@example.com", "Subject", "body",
            attachments=[{"name": "a.txt", "type": "text/plain", "content_base64": base64.b64encode(b"hello").decode()}],
        )
        attachments = list(message.iter_attachments())
        self.assertEqual(len(attachments), 1)
        self.assertEqual(attachments[0].get_payload(decode=True), b"hello")

    def test_find_sent_folder_prefers_special_use(self):
        fake = FakeIMAP(folders=[
            b'(\\HasNoChildren) "/" "INBOX"',
            b'(\\HasNoChildren \\Sent) "/" "[Gmail]/Sent Mail"',
        ])
        self.assertEqual(mail._find_sent_folder(fake), "[Gmail]/Sent Mail")

    def test_send_mail_reports_sent_copy(self):
        smtp = FakeSMTP()
        with mock.patch.object(mail, "_open_smtp", return_value=smtp), \
             mock.patch.object(mail, "_append_sent_copy", return_value=True):
            result = mail.send_mail(ACCOUNT, "pw", "to@example.com", "Hi", "Body")
        self.assertTrue(result["sent_copy"])
        self.assertEqual(smtp.login_args, ("me@example.com", "pw"))
        self.assertEqual(smtp.message["To"], "to@example.com")

    def test_parse_translation_output_markers(self):
        subject, body = mail.parse_translation_output("===SUBJECT===\n你好\n===BODY===\n正文")
        self.assertEqual((subject, body), ("你好", "正文"))

    def test_parse_translation_output_falls_back_to_body(self):
        subject, body = mail.parse_translation_output("只有译文", "原主题")
        self.assertEqual(subject, "原主题")
        self.assertEqual(body, "只有译文")


class MarkAllFakeIMAP:
    """记录 select/search/store/logout，供一键已读测试断言。"""

    def __init__(self, unseen, select_ok=True):
        self.unseen = unseen
        self.select_ok = select_ok
        self.store_calls = []
        self.search_args = []
        self.selected = None
        self.readonly = None
        self.logged_out = False

    def select(self, name, readonly=False):
        self.selected = name
        self.readonly = readonly
        return ("OK" if self.select_ok else "NO"), [b"1"]

    def uid(self, command, *args):
        if command == "search":
            self.search_args.append(args)
            return "OK", [b" ".join(self.unseen)]
        if command == "store":
            self.store_calls.append(args)
            return "OK", [b"1"]
        return "OK", []

    def logout(self):
        self.logged_out = True
        return "BYE", [b"bye"]


class MailMarkAllSeenTest(unittest.TestCase):
    def test_marks_unseen_and_returns_count(self):
        fake = MarkAllFakeIMAP([b"3", b"5", b"9"])
        with mock.patch.object(mail, "_open_imap", return_value=fake):
            count = mail.mark_all_seen(ACCOUNT, "pw")
        self.assertEqual(count, 3)
        self.assertEqual(fake.selected, "INBOX")
        self.assertIs(fake.readonly, False)
        self.assertIn("UNSEEN", fake.search_args[0])
        self.assertEqual(fake.store_calls, [(b"3,5,9", "+FLAGS", "(\\Seen)")])
        self.assertTrue(fake.logged_out)

    def test_no_unseen_returns_zero_without_store(self):
        fake = MarkAllFakeIMAP([])
        with mock.patch.object(mail, "_open_imap", return_value=fake):
            count = mail.mark_all_seen(ACCOUNT, "pw")
        self.assertEqual(count, 0)
        self.assertEqual(fake.store_calls, [])
        self.assertTrue(fake.logged_out)

    def test_select_failure_raises_mail_error(self):
        fake = MarkAllFakeIMAP([b"1"], select_ok=False)
        with mock.patch.object(mail, "_open_imap", return_value=fake):
            with self.assertRaises(mail.MailError):
                mail.mark_all_seen(ACCOUNT, "pw")
        self.assertEqual(fake.store_calls, [])
        self.assertTrue(fake.logged_out)

    def test_single_unseen_uid(self):
        fake = MarkAllFakeIMAP([b"42"])
        with mock.patch.object(mail, "_open_imap", return_value=fake):
            count = mail.mark_all_seen(ACCOUNT, "pw")
        self.assertEqual(count, 1)
        self.assertEqual(fake.store_calls, [(b"42", "+FLAGS", "(\\Seen)")])


if __name__ == "__main__":
    unittest.main()
