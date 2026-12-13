"""邮箱服务：IMAP 收信 + SMTP 发信，账号密码用 fernet 加密落库。

只用标准库（imaplib/smtplib/email），不引第三方依赖。
所有外部连接都有超时，坏服务器不会把工作台挂住。
"""

from __future__ import annotations

import base64
import imaplib
import re
import smtplib
import socket
import time
from concurrent.futures import ThreadPoolExecutor
from email import policy
from email.header import decode_header, make_header
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import formataddr, parsedate_to_datetime
from html.parser import HTMLParser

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


class _HTMLTextExtractor(HTMLParser):
    """把 HTML 正文转成可翻译/可引用的纯文本。"""

    _SKIP = {"script", "style", "head", "title", "noscript"}
    _BLOCK = {
        "p", "div", "br", "li", "tr", "td", "th", "h1", "h2", "h3", "h4",
        "h5", "h6", "blockquote", "pre", "section", "article", "header", "footer",
    }

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.skip_depth = 0

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if tag in self._SKIP:
            self.skip_depth += 1
        elif tag in self._BLOCK:
            self.parts.append("\n")

    def handle_startendtag(self, tag, attrs):
        if tag.lower() in {"br", "hr"}:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        tag = tag.lower()
        if tag in self._SKIP and self.skip_depth:
            self.skip_depth -= 1
        elif tag in self._BLOCK:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.skip_depth:
            self.parts.append(data)

    def get_text(self) -> str:
        text = "".join(self.parts).replace("\xa0", " ")
        text = re.sub(r"[ \t\r\f\v]+", " ", text)
        text = re.sub(r" *\n *", "\n", text)
        text = re.sub(r"\n{3,}", "\n\n", text)
        return text.strip()


def html_to_text(html: str) -> str:
    if not html:
        return ""
    parser = _HTMLTextExtractor()
    try:
        parser.feed(html)
        parser.close()
        return parser.get_text()
    except Exception:
        # 坏 HTML 不能影响读信；至少去掉标签。
        return re.sub(r"<[^>]+>", " ", html).strip()


def _part_text(part) -> str:
    try:
        value = part.get_content()
        if isinstance(value, str):
            return value
    except (LookupError, UnicodeDecodeError, ValueError):
        pass
    payload = part.get_payload(decode=True) or b""
    charset = part.get_content_charset() or "utf-8"
    try:
        return payload.decode(charset, errors="replace")
    except (LookupError, UnicodeDecodeError):
        return payload.decode("utf-8", errors="replace")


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


def _header_row(meta: bytes, raw: bytes) -> dict | None:
    uid_match = re.search(rb"\bUID\s+(\d+)", meta or b"", re.IGNORECASE)
    if not uid_match:
        return None
    flags_match = re.search(rb"FLAGS\s+\(([^)]*)\)", meta or b"", re.IGNORECASE)
    flags = flags_match.group(1).decode(errors="replace") if flags_match else ""
    msg = BytesParser(policy=policy.default).parsebytes(raw or b"")
    return {
        "uid": uid_match.group(1).decode(),
        "from": _decode_header_value(msg.get("From")),
        "subject": _decode_header_value(msg.get("Subject")) or "(无主题)",
        "date": str(msg.get("Date") or ""),
        "seen": "\\seen" in flags.lower(),
    }


def _fetch_header_rows(conn, uids: list[bytes]) -> dict[int, dict]:
    """一次 FETCH 多封邮件头，避免每封一次往返。"""
    if not uids:
        return {}
    typ, data = conn.uid(
        "fetch",
        b",".join(uids),
        "(UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID)])",
    )
    if typ != "OK":
        raise MailError("读取邮件列表失败。")
    rows: dict[int, dict] = {}
    for item in data or []:
        if not isinstance(item, tuple) or len(item) < 2:
            continue
        row = _header_row(item[0] or b"", item[1] or b"")
        if row:
            rows[int(row["uid"])] = row
    return rows


def fetch_inbox(account: dict, password: str, limit: int = 20) -> list[dict]:
    """最近 N 封邮件的摘要：uid、发件人、主题、日期。"""
    conn = _open_imap(account, password)
    try:
        typ, _ = conn.select("INBOX", readonly=True)
        if typ != "OK":
            raise MailError("收件箱（INBOX）打不开。")
        _, data = conn.uid("search", None, "ALL")
        uids = data[0].split()
        latest = uids[-limit:] if len(uids) > limit else uids
        latest.reverse()
        rows: dict[int, dict] = {}
        try:
            rows = _fetch_header_rows(conn, latest)
        except (MailError, imaplib.IMAP4.error, UnicodeDecodeError):
            # 某些老服务器不支持批量 UID 列表；退回逐封读，保证列表不是空的。
            rows = {}
        items = []
        for uid in latest:
            key = int(uid)
            row = rows.get(key)
            if not row:
                _, msg_data = conn.uid("fetch", uid, "(UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID)])")
                for part_data in msg_data or []:
                    if isinstance(part_data, tuple) and len(part_data) >= 2:
                        row = _header_row(part_data[0] or b"", part_data[1] or b"")
                        if row:
                            break
            if row:
                items.append(row)
        return items
    finally:
        _safe_logout(conn)


def fetch_message(account: dict, password: str, uid: str) -> dict:
    """读一封信：text 正文 + html 正文（若有）+ 附件清单。

    HTML-only 邮件会额外抽取纯文本，供翻译和引用使用；原文仍走 iframe。
    """
    conn = _open_imap(account, password)
    try:
        typ, _ = conn.select("INBOX", readonly=True)
        if typ != "OK":
            raise MailError("收件箱（INBOX）打不开。")
        _, msg_data = conn.uid("fetch", uid.encode(), "(RFC822)")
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
                text_body = _part_text(part)
            elif ctype == "text/html" and not html_body:
                html_body = _part_text(part)
        body_from_html = False
        if not text_body.strip() and html_body:
            text_body = html_to_text(html_body)
            body_from_html = True
        message_id = str(msg.get("Message-ID") or "").strip()
        references = str(msg.get("References") or "").strip()
        return {
            "from": _decode_header_value(msg.get("From")),
            "to": _decode_header_value(msg.get("To")),
            "cc": _decode_header_value(msg.get("Cc")),
            "subject": _decode_header_value(msg.get("Subject")) or "(无主题)",
            "date": str(msg.get("Date") or ""),
            "message_id": message_id,
            "references": references,
            "body": (text_body or "")[:20000],
            "body_truncated": len(text_body or "") > 20000,
            "body_from_html": body_from_html,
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
        _, msg_data = conn.uid("fetch", uid.encode(), "(RFC822)")
        raw = msg_data[0][1] if msg_data and msg_data[0] else b""
        msg = BytesParser(policy=policy.default).parsebytes(raw)
        for part in msg.walk():
            if part.get_content_type() == "text/html" and part.get_content_disposition() != "attachment":
                html = _part_text(part)
                # 让所有 <a> 新窗口打开（rel 防 tabnabbing）。已有 target 的不动。
                return re.sub(r"<a\s+(?![^>]*\btarget=)", '<a target="_blank" rel="noopener noreferrer" ', html, flags=re.IGNORECASE)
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
        _, msg_data = conn.uid("fetch", uid.encode(), "(RFC822)")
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
_inbox_cache: dict[tuple[int, int], tuple[float, list[dict]]] = {}
INBOX_CACHE_TTL = 45


def fetch_inbox_cached(account: dict, password: str, limit: int = 20, force: bool = False) -> list[dict]:
    key = (int(account["id"]), int(limit))
    cached = _inbox_cache.get(key)
    if not force and cached and time.time() - cached[0] < INBOX_CACHE_TTL:
        return [dict(item) for item in cached[1]]
    items = fetch_inbox(account, password, limit)
    _inbox_cache[key] = (time.time(), items)
    return [dict(item) for item in items]


def invalidate_inbox_cache(account_id: int) -> None:
    for key in list(_inbox_cache):
        if key[0] == int(account_id):
            _inbox_cache.pop(key, None)


def mark_seen(account: dict, password: str, uid: str) -> None:
    """把某封邮件标记为已读（IMAP \\Seen）。失败不影响读信。"""
    conn = _open_imap(account, password)
    try:
        conn.select("INBOX", readonly=False)
        conn.uid("store", uid.encode(), "+FLAGS", "(\\Seen)")
    finally:
        _safe_logout(conn)


def mark_all_seen(account: dict, password: str) -> int:
    """把收件箱里所有未读邮件标记为已读（IMAP \\Seen），返回本次标记的封数。
    先 SEARCH UNSEEN 再批量 STORE，只动未读邮件；没有未读时返回 0。"""
    conn = _open_imap(account, password)
    try:
        typ, _ = conn.select("INBOX", readonly=False)
        if typ != "OK":
            raise MailError("无法打开收件箱。")
        typ, data = conn.uid("search", None, "UNSEEN")
        if typ != "OK":
            raise MailError("搜索未读邮件失败。")
        uids = (data[0] or b"").split() if data else []
        if not uids:
            return 0
        typ, _ = conn.uid("store", b",".join(uids), "+FLAGS", "(\\Seen)")
        if typ != "OK":
            raise MailError("标记已读失败。")
        return len(uids)
    finally:
        _safe_logout(conn)


def fetch_inbox_multi(accounts_with_passwords: list[tuple[dict, str]], limit: int = 20, force: bool = False) -> tuple[list[dict], list[str]]:
    """聚合收件箱：并发拉多个账号、按日期倒序合并。单个账号任何失败都不影响其他，
    失败的账号名单独返回给前端提示。返回 (邮件列表, 失败账号名列表)。"""

    def one(pair):
        account, password = pair
        try:
            items = fetch_inbox_cached(account, password, limit, force=force)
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
    try:
        return parsedate_to_datetime(value).timestamp()
    except (TypeError, ValueError):
        return 0.0


def _clean_header(value: str, label: str) -> str:
    value = str(value or "").strip()
    if "\r" in value or "\n" in value:
        raise MailError(f"{label}里不能有换行。")
    return value


def build_message(
    account: dict,
    to: str,
    subject: str,
    body: str,
    attachments: list[dict] | None = None,
    cc: str = "",
    bcc: str = "",
    in_reply_to: str = "",
    references: str = "",
) -> EmailMessage:
    """构造邮件；拆出来便于单测，不负责联网。"""
    msg = EmailMessage()
    msg["From"] = formataddr((account["name"] or account["username"], account["username"]))
    msg["To"] = _clean_header(to, "收件人")
    if cc:
        msg["Cc"] = _clean_header(cc, "抄送")
    if bcc:
        msg["Bcc"] = _clean_header(bcc, "密送")
    msg["Subject"] = _clean_header(subject, "主题")
    if in_reply_to:
        msg["In-Reply-To"] = _clean_header(in_reply_to, "In-Reply-To")
    if references:
        msg["References"] = _clean_header(references, "References")
    msg.set_content(body)
    for att in attachments or []:
        try:
            payload = base64.b64decode(att.get("content_base64") or b"", validate=True)
        except (ValueError, TypeError) as exc:
            raise MailError("附件内容不是合法的 base64。") from exc
        maintype, _, subtype = (att.get("type") or "application/octet-stream").partition("/")
        msg.add_attachment(
            payload,
            maintype=maintype or "application",
            subtype=subtype or "octet-stream",
            filename=str(att.get("name") or "attachment"),
        )
    return msg


def _open_smtp(account: dict):
    host, port = account["smtp_host"], int(account["smtp_port"])
    try:
        if port == 465:
            return smtplib.SMTP_SSL(host, port)
        server = smtplib.SMTP(host, port)
        server.starttls()
        return server
    except (OSError, smtplib.SMTPException) as exc:
        raise MailError(f"连不上发件服务器 {host}：{exc}") from exc


def test_connection(account: dict, password: str) -> None:
    """只登录收发服务器，不发信；用于保存前检查授权码和服务器。"""
    conn = _open_imap(account, password)
    try:
        typ, _ = conn.select("INBOX", readonly=True)
        if typ != "OK":
            raise MailError("收件箱（INBOX）打不开。")
    finally:
        _safe_logout(conn)
    try:
        server = _open_smtp(account)
        with server:
            server.login(account["username"], password)
    except smtplib.SMTPAuthenticationError as exc:
        raise MailError("发件登录失败：账号或授权码不对。") from exc
    except (OSError, smtplib.SMTPException) as exc:
        raise MailError(f"发件服务器连接失败：{exc}") from exc


def _decode_mailbox(raw: bytes) -> str:
    text = raw.decode("utf-8", errors="replace").strip()
    if len(text) >= 2 and text[0] == '"' and text[-1] == '"':
        text = text[1:-1].replace('\\"', '"').replace("\\\\", "\\")
    return text


def _mailbox_arg(name: str) -> str:
    return '"' + name.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _find_sent_folder(conn) -> str:
    """找「已发送」文件夹；优先使用服务器声明的 \\Sent，再按常见名字猜。"""
    try:
        typ, data = conn.list()
    except (imaplib.IMAP4.error, OSError):
        return ""
    if typ != "OK":
        return ""
    candidates: list[tuple[str, str]] = []
    for line in data or []:
        if not isinstance(line, bytes):
            continue
        match = re.match(rb"\(([^)]*)\)\s+(?:\"[^\"]*\"|NIL)\s+(.+)$", line.strip(), re.IGNORECASE)
        if not match:
            continue
        flags = match.group(1).decode(errors="replace")
        name = _decode_mailbox(match.group(2))
        if not name:
            continue
        candidates.append((flags, name))
    for flags, name in candidates:
        if "\\Sent" in flags:
            return name
    preferred = ("sent", "sent items", "sent messages", "[gmail]/sent mail", "已发送")
    lowered = [(name.lower(), name) for _, name in candidates]
    for wanted in preferred:
        for lower, name in lowered:
            if lower == wanted or lower.endswith("/" + wanted):
                return name
    for lower, name in lowered:
        if "sent" in lower and "unsent" not in lower:
            return name
    return ""


def _append_sent_copy(account: dict, password: str, raw: bytes) -> bool:
    conn = _open_imap(account, password)
    try:
        folder = _find_sent_folder(conn)
        if not folder:
            return False
        typ, _ = conn.append(
            _mailbox_arg(folder),
            r"(\Seen)",
            imaplib.Time2Internaldate(time.time()),
            raw,
        )
        return typ == "OK"
    finally:
        _safe_logout(conn)


def send_mail(
    account: dict,
    password: str,
    to: str,
    subject: str,
    body: str,
    attachments: list[dict] | None = None,
    cc: str = "",
    bcc: str = "",
    in_reply_to: str = "",
    references: str = "",
) -> dict:
    """SMTP 发信，并尽力保存一份到「已发送」。

    to/cc/bcc 支持逗号分隔多个；attachments 是 [{name, content_base64, type}]。
    返回 {"sent_copy": bool}；保存已发送失败不影响发信结果。
    """
    try:
        msg = build_message(
            account, to, subject, body, attachments,
            cc=cc, bcc=bcc, in_reply_to=in_reply_to, references=references,
        )
        # 先取原始字节：send_message 可能会处理 Bcc 头，已发送副本保留完整内容。
        raw = msg.as_bytes()
    except MailError:
        raise
    except (ValueError, TypeError, UnicodeError) as exc:
        raise MailError(f"邮件内容无效：{exc}") from exc
    server = _open_smtp(account)
    try:
        with server:
            server.login(account["username"], password)
            server.send_message(msg)
    except smtplib.SMTPAuthenticationError as exc:
        raise MailError("发件登录失败：账号或授权码不对。") from exc
    except (OSError, smtplib.SMTPException) as exc:
        raise MailError(f"发件失败：{exc}") from exc

    sent_copy = False
    try:
        sent_copy = _append_sent_copy(account, password, raw)
    except (MailError, imaplib.IMAP4.error, OSError, UnicodeDecodeError):
        sent_copy = False
    return {"sent_copy": sent_copy}


def parse_translation_output(raw: str, fallback_subject: str = "") -> tuple[str, str]:
    """解析模型返回的 SUBJECT/BODY 两段；解析不了就把全文当正文。"""
    text = (raw or "").strip()
    text = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", text)
    text = re.sub(r"\s*```$", "", text).strip()
    patterns = [
        r"===\s*SUBJECT\s*===\s*(.*?)\s*===\s*BODY\s*===\s*(.*)",
        r"(?:^|\n)\s*(?:SUBJECT|主题)\s*[:：]\s*(.*?)\n+\s*(?:BODY|正文)\s*[:：]\s*(.*)",
    ]
    for pattern in patterns:
        match = re.search(pattern, text, re.IGNORECASE | re.DOTALL)
        if match:
            return match.group(1).strip(), match.group(2).strip()
    return fallback_subject, text
