"""邮箱服务：IMAP 收信 + SMTP 发信，账号密码用 fernet 加密落库。

只用标准库（imaplib/smtplib/email），不引第三方依赖。
所有外部连接都有超时，坏服务器不会把工作台挂住。
"""

from __future__ import annotations

import imaplib
import smtplib
import socket
import time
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
    # 163/QQ/126 等国产邮箱要求登录后先发一条 IMAP ID 命令，否则不让 SELECT（会报
    # "command SEARCH illegal in state AUTH"）。RFC 2971 的 ID 在任何状态都合法。
    try:
        imaplib.Commands.setdefault("ID", ("NONAUTH", "AUTH", "SELECTED"))
        conn._simple_command("ID", '("name" "workbench" "version" "1.0" "vendor" "backon")')
    except Exception:
        pass  # 不支持的服务器忽略即可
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
        typ, _ = conn.select("INBOX", readonly=True)
        if typ != "OK":
            raise MailError("收件箱（INBOX）打不开。")
        _, data = conn.search(None, "ALL")
        uids = data[0].split()
        latest = uids[-limit:] if len(uids) > limit else uids
        latest.reverse()
        items = []
        for uid in latest:
            _, msg_data = conn.fetch(uid, "(FLAGS BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])")
            flags = ""
            raw = b""
            for part_data in msg_data:
                if isinstance(part_data, tuple) and part_data[0] and b"FLAGS" in part_data[0]:
                    flags = part_data[0].decode(errors="replace")
                    raw = part_data[1]
            msg = BytesParser(policy=policy.default).parsebytes(raw)
            items.append({
                "uid": uid.decode(),
                "from": _decode_header_value(msg.get("From")),
                "subject": _decode_header_value(msg.get("Subject")) or "(无主题)",
                "date": str(msg.get("Date") or ""),
                "seen": "\\Seen" in flags,
            })
        return items
    finally:
        _safe_logout(conn)


def fetch_message(account: dict, password: str, uid: str) -> dict:
    """读一封信：text 正文 + html 正文（若有）+ 附件清单。"""
    conn = _open_imap(account, password)
    try:
        typ, _ = conn.select("INBOX", readonly=True)
        if typ != "OK":
            raise MailError("收件箱（INBOX）打不开。")
        _, msg_data = conn.fetch(uid.encode(), "(RFC822)")
        raw = msg_data[0][1] if msg_data and msg_data[0] else b""
        msg = BytesParser(policy=policy.default).parsebytes(raw)
        text_body = ""
        html_body = ""
        attachments = []
        for index, part in enumerate(msg.walk()):
            ctype = part.get_content_type()
            disposition = part.get_content_disposition()
            filename = part.get_filename()
            if disposition == "attachment" or filename:
                attachments.append({
                    "index": index,
                    "filename": _decode_header_value(filename) or f"附件{index}",
                    "size": len(part.get_payload(decode=True) or b""),
                    "type": ctype,
                })
                continue
            if ctype == "text/plain" and not text_body:
                text_body = part.get_content()
            elif ctype == "text/html" and not html_body:
                html_body = part.get_content()
        return {
            "from": _decode_header_value(msg.get("From")),
            "subject": _decode_header_value(msg.get("Subject")) or "(无主题)",
            "date": str(msg.get("Date") or ""),
            "body": (text_body or "")[:20000],
            "html": bool(html_body),
            "attachments": attachments,
        }
    finally:
        _safe_logout(conn)


def fetch_message_html(account: dict, password: str, uid: str) -> str:
    """取 HTML 正文，并把链接改写成新标签页打开（配合 iframe 的 sandbox=allow-popups）。"""
    conn = _open_imap(account, password)
    try:
        typ, _ = conn.select("INBOX", readonly=True)
        if typ != "OK":
            raise MailError("收件箱（INBOX）打不开。")
        _, msg_data = conn.fetch(uid.encode(), "(RFC822)")
        raw = msg_data[0][1] if msg_data and msg_data[0] else b""
        msg = BytesParser(policy=policy.default).parsebytes(raw)
        for part in msg.walk():
            if part.get_content_type() == "text/html" and part.get_content_disposition() != "attachment":
                html = part.get_content()
                # 让所有 <a> 新窗口打开（rel 防 tabnabbing）。已有 target 的不动。
                import re as _re
                return _re.sub(r"<a\s+(?![^>]*\btarget=)", '<a target="_blank" rel="noopener noreferrer" ', html, flags=_re.IGNORECASE)
        return ""
    finally:
        _safe_logout(conn)


def fetch_attachment(account: dict, password: str, uid: str, index: int) -> tuple[str, str, bytes]:
    """取某个附件：返回 (filename, content_type, bytes)。"""
    conn = _open_imap(account, password)
    try:
        typ, _ = conn.select("INBOX", readonly=True)
        if typ != "OK":
            raise MailError("收件箱（INBOX）打不开。")
        _, msg_data = conn.fetch(uid.encode(), "(RFC822)")
        raw = msg_data[0][1] if msg_data and msg_data[0] else b""
        msg = BytesParser(policy=policy.default).parsebytes(raw)
        for i, part in enumerate(msg.walk()):
            if i == index:
                filename = _decode_header_value(part.get_filename()) or f"附件{index}"
                payload = part.get_payload(decode=True) or b""
                return filename, part.get_content_type(), payload
        raise MailError("附件不存在。")
    finally:
        _safe_logout(conn)


# 收件箱短缓存：45 秒内重复拉同一账号直接返回缓存（聚合/切换/自动刷新都快）
_inbox_cache: dict[int, tuple[float, list[dict]]] = {}
INBOX_CACHE_TTL = 45


def fetch_inbox_cached(account: dict, password: str, limit: int = 20) -> list[dict]:
    key = int(account["id"])
    cached = _inbox_cache.get(key)
    if cached and time.time() - cached[0] < INBOX_CACHE_TTL:
        return [dict(item) for item in cached[1]]
    items = fetch_inbox(account, password, limit)
    _inbox_cache[key] = (time.time(), items)
    return [dict(item) for item in items]


def invalidate_inbox_cache(account_id: int) -> None:
    _inbox_cache.pop(int(account_id), None)


def mark_seen(account: dict, password: str, uid: str) -> None:
    """把某封邮件标记为已读（IMAP \\Seen）。失败不影响读信。"""
    conn = _open_imap(account, password)
    try:
        conn.select("INBOX", readonly=False)
        conn.store(uid.encode(), "+FLAGS", "(\\Seen)")
    finally:
        _safe_logout(conn)


def fetch_inbox_multi(accounts_with_passwords: list[tuple[dict, str]], limit: int = 20) -> tuple[list[dict], list[str]]:
    """聚合收件箱：并发拉多个账号、按日期倒序合并。单个账号任何失败都不影响其他，
    失败的账号名单独返回给前端提示。返回 (邮件列表, 失败账号名列表)。"""

    def one(pair):
        account, password = pair
        try:
            items = fetch_inbox_cached(account, password, limit)
            for item in items:
                item["account_id"] = account["id"]
                item["account_name"] = account["name"]
            return items, None
        except Exception:
            return [], account.get("name", "未知账号")

    failed = []
    with ThreadPoolExecutor(max_workers=min(8, max(1, len(accounts_with_passwords)))) as pool:
        groups = list(pool.map(one, accounts_with_passwords))
    merged = []
    for items, fail_name in groups:
        if fail_name:
            failed.append(fail_name)
        else:
            merged.extend(items)
    merged.sort(key=lambda item: _date_key(item.get("date", "")), reverse=True)
    return merged[:limit], failed


def _date_key(value: str) -> float:
    from email.utils import parsedate_to_datetime
    try:
        return parsedate_to_datetime(value).timestamp()
    except (TypeError, ValueError):
        return 0.0


def send_mail(account: dict, password: str, to: str, subject: str, body: str, attachments: list[dict] | None = None) -> None:
    """SMTP 发信。to 支持逗号分隔多个；attachments 是 [{name, content_base64, type}]。"""
    import base64
    msg = EmailMessage()
    msg["From"] = formataddr((account["name"] or account["username"], account["username"]))
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    for att in attachments or []:
        payload = base64.b64decode(att.get("content_base64") or b"")
        maintype, _, subtype = (att.get("type") or "application/octet-stream").partition("/")
        msg.add_attachment(payload, maintype=maintype or "application", subtype=subtype or "octet-stream",
                           filename=str(att.get("name") or "attachment"))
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
