"""邮箱服务：IMAP 收信 + SMTP 发信，账号密码用 fernet 加密落库。

只用标准库（imaplib/smtplib/email），不引第三方依赖。
所有外部连接都有超时，坏服务器不会把工作台挂住。
"""

from __future__ import annotations

import imaplib
import smtplib
import socket
from concurrent.futures import ThreadPoolExecutor
from email.header import decode_header, make_header
from email.message import EmailMessage
from email.parser import BytesParser
from email import policy
from email.utils import parseaddr, formataddr

socket.setdefaulttimeout(20)


class MailError(RuntimeError):
    pass


def _decode_header_value(value: str | None) -> str:
    if not value:
        return ""
    try:
        return str(make_header(decode_header(value)))
    except Exception:
        return value


def _open_imap(account: dict, password: str) -> imaplib.IMAP4_SSL:
    try:
        conn = imaplib.IMAP4_SSL(account["imap_host"], int(account["imap_port"]))
    except (OSError, socket.error) as exc:
        raise MailError(f"连不上收件服务器 {account['imap_host']}：{exc}") from exc
    try:
        conn.login(account["username"], password)
    except imaplib.IMAP4.error as exc:
        _safe_logout(conn)
        raise MailError("收件登录失败：账号或授权码不对（很多邮箱要用「客户端授权码」不是登录密码）。") from exc
    return conn


def _safe_logout(conn) -> None:
    try:
        conn.logout()
    except Exception:
        pass


def fetch_inbox(account: dict, password: str, limit: int = 20) -> list[dict]:
    """最近 N 封邮件的摘要：uid、发件人、主题、日期。"""
    conn = _open_imap(account, password)
    try:
        conn.select("INBOX", readonly=True)
        _, data = conn.search(None, "ALL")
        uids = data[0].split()
        latest = uids[-limit:] if len(uids) > limit else uids
        latest.reverse()
        items = []
        for uid in latest:
            _, msg_data = conn.fetch(uid, "(BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])")
            raw = msg_data[0][1] if msg_data and msg_data[0] else b""
            msg = BytesParser(policy=policy.default).parsebytes(raw)
            items.append({
                "uid": uid.decode(),
                "from": _decode_header_value(msg.get("From")),
                "subject": _decode_header_value(msg.get("Subject")) or "(无主题)",
                "date": str(msg.get("Date") or ""),
            })
        return items
    finally:
        _safe_logout(conn)


def fetch_message(account: dict, password: str, uid: str) -> dict:
    """读一封信的正文（优先 text/plain）。"""
    conn = _open_imap(account, password)
    try:
        conn.select("INBOX", readonly=True)
        _, msg_data = conn.fetch(uid.encode(), "(RFC822)")
        raw = msg_data[0][1] if msg_data and msg_data[0] else b""
        msg = BytesParser(policy=policy.default).parsebytes(raw)
        body = ""
        if msg.is_multipart():
            for part in msg.walk():
                if part.get_content_type() == "text/plain" and part.get_content_disposition() != "attachment":
                    body = part.get_content()
                    break
            else:
                for part in msg.walk():
                    if part.get_content_type() == "text/html" and part.get_content_disposition() != "attachment":
                        import re
                        body = re.sub(r"<[^>]+>", "", part.get_content())
                        break
        else:
            body = msg.get_content()
        return {
            "from": _decode_header_value(msg.get("From")),
            "subject": _decode_header_value(msg.get("Subject")) or "(无主题)",
            "date": str(msg.get("Date") or ""),
            "body": body[:20000],
        }
    finally:
        _safe_logout(conn)


def fetch_inbox_multi(accounts_with_passwords: list[tuple[dict, str]], limit: int = 20) -> list[dict]:
    """聚合收件箱：并发拉多个账号的收件箱，按日期倒序合并。单个账号失败不影响其他。"""

    def one(pair):
        account, password = pair
        try:
            items = fetch_inbox(account, password, limit)
            for item in items:
                item["account_id"] = account["id"]
                item["account_name"] = account["name"]
            return items
        except MailError:
            return []

    with ThreadPoolExecutor(max_workers=min(8, max(1, len(accounts_with_passwords)))) as pool:
        groups = list(pool.map(one, accounts_with_passwords))
    merged = [item for group in groups for item in group]
    merged.sort(key=lambda item: _date_key(item.get("date", "")), reverse=True)
    return merged[:limit]


def _date_key(value: str) -> float:
    from email.utils import parsedate_to_datetime
    try:
        return parsedate_to_datetime(value).timestamp()
    except (TypeError, ValueError):
        return 0.0


def send_mail(account: dict, password: str, to: str, subject: str, body: str) -> None:
    """SMTP 发信。to 支持逗号分隔多个。"""
    msg = EmailMessage()
    msg["From"] = formataddr((account["name"] or account["username"], account["username"]))
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    host, port = account["smtp_host"], int(account["smtp_port"])
    try:
        if port == 465:
            server = smtplib.SMTP_SSL(host, port)
        else:
            server = smtplib.SMTP(host, port)
            server.starttls()
        with server:
            server.login(account["username"], password)
            server.send_message(msg)
    except smtplib.SMTPAuthenticationError as exc:
        raise MailError("发件登录失败：账号或授权码不对。") from exc
    except (OSError, smtplib.SMTPException) as exc:
        raise MailError(f"发件失败：{exc}") from exc
