"""Free-first email translation with provider fallback and local quota tracking.

The chain is deliberately ordered by cost and availability:

1. Google's public gtx endpoint (no key, unofficial, no hard quota).
2. Azure Translator (if ``AZURE_TRANSLATOR_KEY`` is set; F0 free tier).
3. DeepL API Free (if ``DEEPL_API_KEY`` is set).
4. MyMemory (no key, 5,000 chars/day).
5. The caller may fall back to its configured AI model after these fail.

No self-hosted translation engine is included: the target machine is too small for
Argos/LibreTranslate models.  Provider keys are read from the encrypted
``translation_credentials`` table, with process environment values kept as a
fallback for deployments that still use ``AZURE_TRANSLATOR_KEY`` / ``DEEPL_API_KEY``.

The SQLite tables store counters/cooldowns and encrypted credentials, never email
text or plaintext keys.
"""
from __future__ import annotations

import html
import json
import os
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Callable

try:  # Python 3.9+ on the production host.
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover - only for very old runtimes
    ZoneInfo = None  # type: ignore[assignment]


TARGET_LABELS = {
    "zh-CN": "简体中文",
    "zh-TW": "繁體中文",
    "en": "English",
    "ja": "日本語",
    "ko": "한국어",
    "fr": "Français",
    "de": "Deutsch",
    "es": "Español",
    "ru": "Русский",
}

AZURE_TARGETS = {
    "zh-CN": "zh-Hans",
    "zh-TW": "zh-Hant",
    "en": "en",
    "ja": "ja",
    "ko": "ko",
    "fr": "fr",
    "de": "de",
    "es": "es",
    "ru": "ru",
}

DEEPL_TARGETS = {
    "zh-CN": "ZH",
    "zh-TW": "ZH-HANT",
    "en": "EN",
    "ja": "JA",
    "ko": "KO",
    "fr": "FR",
    "de": "DE",
    "es": "ES",
    "ru": "RU",
}

GOOGLE_ENDPOINT = "https://translate.googleapis.com/translate_a/single"
MYMEMORY_ENDPOINT = "https://api.mymemory.translated.net/get"
AZURE_DEFAULT_ENDPOINT = "https://api.cognitive.microsofttranslator.com"
DEEPL_FREE_ENDPOINT = "https://api-free.deepl.com/v2/translate"
DEEPL_PRO_ENDPOINT = "https://api.deepl.com/v2/translate"

CREDENTIAL_PROVIDERS = {
    "azure": "Azure Translator",
    "deepl": "DeepL",
}


class TranslationError(Exception):
    """A provider failed.  ``fallback`` tells the chain whether to continue."""

    def __init__(
        self,
        message: str,
        *,
        status: int | None = None,
        quota: bool = False,
        retryable: bool = True,
        fallback: bool = True,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.quota = quota
        self.retryable = retryable
        self.fallback = fallback


class AllProvidersFailed(TranslationError):
    """Every configured free provider failed."""

    def __init__(self, attempts: list[dict]) -> None:
        self.attempts = attempts
        detail = "；".join(
            f"{item.get('label') or item.get('provider')}: {item.get('error') or '不可用'}"
            for item in attempts[:4]
        )
        super().__init__(f"所有免费翻译服务都不可用（{detail}）", retryable=True)


@dataclass(frozen=True)
class Provider:
    id: str
    label: str
    limit: int | None
    period: str | None  # "day" or "month"
    max_chars: int
    max_bytes: int | None
    translator: Callable[[str, str, dict], str]


@dataclass
class TranslationResult:
    subject: str
    body: str
    provider: str
    provider_label: str
    model: str = ""


def ensure_schema(conn) -> None:
    """Create the small usage/cooldown tables.  Safe to call repeatedly."""
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS translation_usage (
            provider TEXT NOT NULL,
            period TEXT NOT NULL,
            chars INTEGER NOT NULL DEFAULT 0,
            requests INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (provider, period)
        );
        CREATE TABLE IF NOT EXISTS translation_provider_state (
            provider TEXT PRIMARY KEY,
            cooldown_until TEXT,
            last_error TEXT,
            last_success_at TEXT
        );
        CREATE TABLE IF NOT EXISTS translation_credentials (
            provider TEXT PRIMARY KEY,
            secret_encrypted BLOB NOT NULL,
            config_json TEXT NOT NULL DEFAULT '{}',
            updated_at TEXT NOT NULL
        );
        """
    )
    conn.commit()


def _credential_rows(conn) -> dict:
    if conn is None:
        return {}
    return {
        row["provider"]: row
        for row in conn.execute(
            "SELECT provider,secret_encrypted,config_json,updated_at FROM translation_credentials"
        ).fetchall()
    }


def _credential_config(row) -> dict:
    try:
        value = json.loads(row["config_json"] or "{}")
        return value if isinstance(value, dict) else {}
    except (TypeError, ValueError, json.JSONDecodeError):
        return {}


def _decrypt_credential(fernet, row) -> str | None:
    try:
        return fernet.decrypt(row["secret_encrypted"]).decode("utf-8")
    except Exception:
        return None


def public_credentials(conn, *, fernet, base_env: dict | None = None) -> dict:
    """Return non-secret provider state for the settings UI.

    The API must never receive a full key.  A configured key is represented by
    ``configured`` plus its last four characters so the user can recognise it.
    """
    base_env = dict(os.environ if base_env is None else base_env)
    rows = _credential_rows(conn)
    providers: dict[str, dict] = {}
    for provider, label in CREDENTIAL_PROVIDERS.items():
        item = {
            "id": provider,
            "label": label,
            "configured": False,
            "source": None,
            "hint": "",
            "region": "",
            "updated_at": "",
            "error": "",
        }
        row = rows.get(provider)
        if row is not None:
            item["source"] = "settings"
            item["updated_at"] = str(row["updated_at"] or "")
            config = _credential_config(row)
            item["region"] = str(config.get("region") or "")
            secret = _decrypt_credential(fernet, row)
            if secret is None:
                item["error"] = "密钥读取失败，请重新保存。"
            elif not secret:
                item["error"] = "密钥为空，请重新保存。"
            else:
                item["configured"] = True
                item["hint"] = secret[-4:] if len(secret) >= 4 else "已配置"
        else:
            env_key = ""
            if provider == "azure":
                env_key = str(base_env.get("AZURE_TRANSLATOR_KEY") or "").strip()
                item["region"] = str(base_env.get("AZURE_TRANSLATOR_REGION") or "").strip()
            elif provider == "deepl":
                env_key = str(base_env.get("DEEPL_API_KEY") or "").strip()
            if env_key:
                item["configured"] = True
                item["source"] = "environment"
                item["hint"] = "环境变量"
        providers[provider] = item
    return {"providers": providers}


def credential_env(conn, *, fernet, base_env: dict | None = None) -> dict:
    """Merge decrypted database credentials over the process environment.

    Database settings always win over environment variables for the same
    provider.  If a stored key cannot be decrypted, the environment key for that
    provider is removed rather than silently using a stale credential.
    """
    env = dict(os.environ if base_env is None else base_env)
    for provider, row in _credential_rows(conn).items():
        if provider not in CREDENTIAL_PROVIDERS:
            continue
        secret = _decrypt_credential(fernet, row)
        config = _credential_config(row)
        if provider == "azure":
            if not secret:
                env.pop("AZURE_TRANSLATOR_KEY", None)
                env.pop("AZURE_TRANSLATOR_REGION", None)
                env.pop("AZURE_TRANSLATOR_ENDPOINT", None)
                continue
            env["AZURE_TRANSLATOR_KEY"] = secret
            region = str(config.get("region") or "").strip()
            if region:
                env["AZURE_TRANSLATOR_REGION"] = region
            else:
                env.pop("AZURE_TRANSLATOR_REGION", None)
            endpoint = str(config.get("endpoint") or "").strip()
            if endpoint:
                env["AZURE_TRANSLATOR_ENDPOINT"] = endpoint
            else:
                env.pop("AZURE_TRANSLATOR_ENDPOINT", None)
        elif provider == "deepl":
            if not secret:
                env.pop("DEEPL_API_KEY", None)
                env.pop("DEEPL_API_URL", None)
                continue
            env["DEEPL_API_KEY"] = secret
            endpoint = str(config.get("endpoint") or "").strip()
            if endpoint:
                env["DEEPL_API_URL"] = endpoint
            else:
                env.pop("DEEPL_API_URL", None)
    return env


def save_credential(
    conn,
    provider: str,
    secret: str,
    *,
    fernet,
    config: dict | None = None,
    now: datetime | None = None,
) -> dict:
    """Encrypt and upsert one provider credential, or update its config.

    An empty ``secret`` means “keep the existing key” when a row already exists;
    it is only rejected when there is nothing to keep.
    """
    provider = str(provider or "").strip()
    if provider not in CREDENTIAL_PROVIDERS:
        raise ValueError("不支持的翻译服务。")
    secret = str(secret or "").strip()
    if len(secret) > 1000:
        raise ValueError("密钥过长。")
    row = conn.execute(
        "SELECT provider,config_json FROM translation_credentials WHERE provider=?",
        (provider,),
    ).fetchone()
    if not secret and row is None:
        raise ValueError("请填写 API key。")
    merged = _credential_config(row) if row is not None else {}
    if isinstance(config, dict):
        for key in ("region", "endpoint"):
            if key not in config:
                continue
            value = str(config.get(key) or "").strip()[:300]
            if value:
                merged[key] = value
            else:
                merged.pop(key, None)
    config_json = json.dumps(merged, ensure_ascii=False, separators=(",", ":"))
    stamp = (now or datetime.now(timezone.utc)).isoformat(timespec="seconds")
    if secret:
        encrypted = fernet.encrypt(secret.encode("utf-8"))
        conn.execute(
            """
            INSERT INTO translation_credentials(provider, secret_encrypted, config_json, updated_at)
            VALUES(?, ?, ?, ?)
            ON CONFLICT(provider) DO UPDATE SET
                secret_encrypted = excluded.secret_encrypted,
                config_json = excluded.config_json,
                updated_at = excluded.updated_at
            """,
            (provider, encrypted, config_json, stamp),
        )
    else:
        conn.execute(
            "UPDATE translation_credentials SET config_json=?, updated_at=? WHERE provider=?",
            (config_json, stamp, provider),
        )
    # A new/changed key is a new quota and should be retryable immediately.
    if secret:
        conn.execute("DELETE FROM translation_usage WHERE provider=?", (provider,))
    conn.execute("DELETE FROM translation_provider_state WHERE provider=?", (provider,))
    conn.commit()
    return {"provider": provider, "configured": True}


def delete_credential(conn, provider: str) -> bool:
    provider = str(provider or "").strip()
    if provider not in CREDENTIAL_PROVIDERS:
        raise ValueError("不支持的翻译服务。")
    cur = conn.execute("DELETE FROM translation_credentials WHERE provider=?", (provider,))
    conn.execute("DELETE FROM translation_provider_state WHERE provider=?", (provider,))
    conn.execute("DELETE FROM translation_usage WHERE provider=?", (provider,))
    conn.commit()
    return bool(cur.rowcount)


def _local_now(value: datetime | None = None) -> datetime:
    if value is not None:
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone(timedelta(hours=8)))
        return value
    if ZoneInfo is not None:
        return datetime.now(ZoneInfo("Asia/Shanghai"))
    return datetime.now(timezone(timedelta(hours=8)))


def _iso(value: datetime) -> str:
    return value.isoformat(timespec="seconds")


def _period_key(provider: Provider, now: datetime) -> str:
    if provider.period == "day":
        return now.strftime("%Y-%m-%d")
    if provider.period == "month":
        return now.strftime("%Y-%m")
    return "all"


def _period_reset(provider: Provider, now: datetime) -> datetime:
    if provider.period == "day":
        return (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    if provider.period == "month":
        if now.month == 12:
            return now.replace(year=now.year + 1, month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
        return now.replace(month=now.month + 1, day=1, hour=0, minute=0, second=0, microsecond=0)
    return now + timedelta(days=1)


def _used_chars(conn, provider: Provider, now: datetime) -> int:
    if conn is None or provider.limit is None:
        return 0
    row = conn.execute(
        "SELECT chars FROM translation_usage WHERE provider=? AND period=?",
        (provider.id, _period_key(provider, now)),
    ).fetchone()
    return int(row["chars"] if row is not None and not isinstance(row, tuple) else (row[0] if row else 0))


def _provider_ready(conn, provider: Provider, now: datetime) -> bool:
    if conn is None:
        return True
    row = conn.execute(
        "SELECT cooldown_until FROM translation_provider_state WHERE provider=?",
        (provider.id,),
    ).fetchone()
    if row is not None:
        cooldown = row["cooldown_until"] if not isinstance(row, tuple) else row[0]
        if cooldown:
            try:
                if datetime.fromisoformat(str(cooldown)) > now:
                    return False
            except ValueError:
                pass
    if provider.limit is not None and _used_chars(conn, provider, now) >= provider.limit:
        return False
    return True


def _record_usage(conn, provider: Provider, chars: int, now: datetime) -> None:
    if conn is None:
        return
    conn.execute(
        """
        INSERT INTO translation_usage(provider, period, chars, requests, updated_at)
        VALUES(?, ?, ?, 1, ?)
        ON CONFLICT(provider, period) DO UPDATE SET
            chars = chars + excluded.chars,
            requests = requests + 1,
            updated_at = excluded.updated_at
        """,
        (provider.id, _period_key(provider, now), max(0, int(chars)), _iso(now)),
    )
    conn.commit()


def _record_success(conn, provider: Provider, now: datetime) -> None:
    if conn is None:
        return
    conn.execute(
        """
        INSERT INTO translation_provider_state(provider, cooldown_until, last_error, last_success_at)
        VALUES(?, NULL, NULL, ?)
        ON CONFLICT(provider) DO UPDATE SET
            cooldown_until = NULL,
            last_error = NULL,
            last_success_at = excluded.last_success_at
        """,
        (provider.id, _iso(now)),
    )
    conn.commit()


def _record_failure(conn, provider: Provider, exc: TranslationError, now: datetime) -> None:
    if conn is None:
        return
    if exc.quota and provider.period == "day":
        cooldown = _period_reset(provider, now)
    elif exc.quota and provider.period == "month" and exc.status in (403, 456):
        cooldown = _period_reset(provider, now)
    elif exc.status in (401, 403):
        cooldown = now + timedelta(hours=24)
    elif exc.status == 429 or exc.quota:
        cooldown = now + timedelta(minutes=15)
    else:
        cooldown = now + timedelta(minutes=5)
    error = str(exc)[:500]
    conn.execute(
        """
        INSERT INTO translation_provider_state(provider, cooldown_until, last_error, last_success_at)
        VALUES(?, ?, ?, NULL)
        ON CONFLICT(provider) DO UPDATE SET
            cooldown_until = excluded.cooldown_until,
            last_error = excluded.last_error
        """,
        (provider.id, _iso(cooldown), error),
    )
    conn.commit()


def _read_json(request: urllib.request.Request, timeout: float, label: str):
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read(2_000_000)
    except urllib.error.HTTPError as exc:
        code = int(exc.code or 0)
        try:
            detail = exc.read(2000).decode("utf-8", "replace")
        except Exception:
            detail = ""
        lower = detail.lower()
        quota = code in (429, 456) or "quota" in lower or "limit exceeded" in lower
        message = f"{label} 返回 HTTP {code}"
        raise TranslationError(
            message,
            status=code,
            quota=quota,
            retryable=code >= 500 or code in (408, 429, 456),
            fallback=code != 400,
        ) from exc
    except (urllib.error.URLError, TimeoutError, socket.timeout, OSError) as exc:
        raise TranslationError(f"{label} 连接失败：{exc}") from exc
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise TranslationError(f"{label} 返回了无法解析的内容") from exc


def _translate_google(text: str, target: str, env: dict) -> str:
    body = urllib.parse.urlencode(
        {"client": "gtx", "sl": "auto", "tl": target, "dt": "t", "q": text}
    ).encode("utf-8")
    request = urllib.request.Request(
        GOOGLE_ENDPOINT,
        data=body,
        headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "Mozilla/5.0 (compatible; PersonalWorkbench/0.2)",
        },
        method="POST",
    )
    payload = _read_json(request, _timeout(env), "Google 翻译")
    try:
        segments = payload[0]
        translated = "".join(
            str(segment[0])
            for segment in segments
            if isinstance(segment, list) and segment and isinstance(segment[0], str)
        )
    except (TypeError, IndexError, KeyError) as exc:
        raise TranslationError("Google 翻译未返回可识别的译文") from exc
    if not translated.strip():
        raise TranslationError("Google 翻译返回了空内容")
    return translated


def _translate_mymemory(text: str, target: str, env: dict) -> str:
    params = {"q": text, "langpair": f"Autodetect|{target}"}
    email = str(env.get("MYMEMORY_EMAIL") or "").strip()
    if email:
        params["de"] = email
    request = urllib.request.Request(
        MYMEMORY_ENDPOINT + "?" + urllib.parse.urlencode(params),
        headers={"User-Agent": "PersonalWorkbench/0.2", "Accept": "application/json"},
        method="GET",
    )
    payload = _read_json(request, _timeout(env), "MyMemory")
    try:
        status = int(payload.get("responseStatus") or 200)
    except (TypeError, ValueError):
        status = 200
    if payload.get("quotaFinished"):
        raise TranslationError("MyMemory 今日免费额度已用完", status=429, quota=True)
    if status >= 400:
        raise TranslationError(f"MyMemory 返回 HTTP {status}", status=status, quota=status == 429)
    data = payload.get("responseData") or {}
    translated = str(data.get("translatedText") or "")
    upper = translated.upper()
    if "MYMEMORY WARNING" in upper or "USED ALL AVAILABLE FREE TRANSLATIONS" in upper:
        quota = "USED ALL" in upper or "QUOTA" in upper
        raise TranslationError(
            "MyMemory 今日免费额度已用完" if quota else "MyMemory 拒绝了这段文本",
            status=429 if quota else 400,
            quota=quota,
            fallback=quota,
        )
    if "INVALID SOURCE LANGUAGE" in upper or "QUERY LENGTH LIMIT" in upper:
        raise TranslationError("MyMemory 拒绝了这段文本", status=400)
    if not translated.strip():
        raise TranslationError("MyMemory 返回了空内容")
    return html.unescape(translated)


def _translate_azure(text: str, target: str, env: dict) -> str:
    key = str(env.get("AZURE_TRANSLATOR_KEY") or "").strip()
    endpoint = str(env.get("AZURE_TRANSLATOR_ENDPOINT") or AZURE_DEFAULT_ENDPOINT).rstrip("/")
    query = urllib.parse.urlencode({"api-version": "3.0", "to": AZURE_TARGETS[target]})
    headers = {
        "Ocp-Apim-Subscription-Key": key,
        "Content-Type": "application/json",
        "User-Agent": "PersonalWorkbench/0.2",
    }
    region = str(env.get("AZURE_TRANSLATOR_REGION") or "").strip()
    if region:
        headers["Ocp-Apim-Subscription-Region"] = region
    request = urllib.request.Request(
        f"{endpoint}/translate?{query}",
        data=json.dumps([{"Text": text}], ensure_ascii=False).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    payload = _read_json(request, _timeout(env), "Azure Translator")
    try:
        translated = str(payload[0]["translations"][0]["text"])
    except (TypeError, IndexError, KeyError) as exc:
        raise TranslationError("Azure Translator 未返回可识别的译文") from exc
    if not translated.strip():
        raise TranslationError("Azure Translator 返回了空内容")
    return translated


def _translate_deepl(text: str, target: str, env: dict) -> str:
    key = str(env.get("DEEPL_API_KEY") or "").strip()
    endpoint = str(env.get("DEEPL_API_URL") or "").strip()
    if not endpoint:
        endpoint = DEEPL_FREE_ENDPOINT if key.startswith(":fx") else DEEPL_PRO_ENDPOINT
    request = urllib.request.Request(
        endpoint,
        data=urllib.parse.urlencode(
            {"auth_key": key, "text": text, "target_lang": DEEPL_TARGETS[target]}
        ).encode("utf-8"),
        headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "PersonalWorkbench/0.2",
        },
        method="POST",
    )
    payload = _read_json(request, _timeout(env), "DeepL")
    try:
        translated = str(payload["translations"][0]["text"])
    except (TypeError, IndexError, KeyError) as exc:
        raise TranslationError("DeepL 未返回可识别的译文") from exc
    if not translated.strip():
        raise TranslationError("DeepL 返回了空内容")
    return translated


def _timeout(env: dict) -> float:
    try:
        return max(5.0, min(float(env.get("TRANSLATION_TIMEOUT") or 15), 30.0))
    except (TypeError, ValueError):
        return 15.0


def build_providers(env: dict | None = None) -> list[Provider]:
    env = dict(os.environ if env is None else env)
    providers: list[Provider] = []
    if str(env.get("TRANSLATION_GOOGLE_ENABLED") or "1").strip() != "0":
        providers.append(
            Provider("google_free", "Google 翻译", None, None, 12_000, None, _translate_google)
        )
    if str(env.get("AZURE_TRANSLATOR_KEY") or "").strip():
        providers.append(
            Provider("azure", "Azure Translator", 2_000_000, "month", 12_000, None, _translate_azure)
        )
    if str(env.get("DEEPL_API_KEY") or "").strip():
        providers.append(
            Provider("deepl", "DeepL", 500_000, "month", 12_000, None, _translate_deepl)
        )
    mymemory_limit = 50_000 if str(env.get("MYMEMORY_EMAIL") or "").strip() else 5_000
    configured_limit = str(env.get("MYMEMORY_DAILY_LIMIT") or "").strip()
    if configured_limit:
        try:
            mymemory_limit = max(0, int(configured_limit))
        except ValueError:
            pass
    providers.append(
        Provider("mymemory", "MyMemory", mymemory_limit, "day", 5_000, 450, _translate_mymemory)
    )
    return providers


def _hard_split(text: str, max_chars: int, max_bytes: int | None) -> list[str]:
    chunks: list[str] = []
    buffer: list[str] = []
    size = 0
    byte_size = 0
    for char in text:
        char_bytes = len(char.encode("utf-8"))
        if buffer and (size + 1 > max_chars or (max_bytes is not None and byte_size + char_bytes > max_bytes)):
            chunks.append("".join(buffer))
            buffer = []
            size = 0
            byte_size = 0
        buffer.append(char)
        size += 1
        byte_size += char_bytes
    if buffer:
        chunks.append("".join(buffer))
    return chunks


def _chunk_text(text: str, max_chars: int, max_bytes: int | None = None) -> list[str]:
    """Split only when a provider needs it; keep paragraph/line separators."""
    if len(text) <= max_chars and (max_bytes is None or len(text.encode("utf-8")) <= max_bytes):
        return [text]
    chunks: list[str] = []
    buffer = ""
    for token in re.split(r"(\n{2,}|\n)", text):
        if not token:
            continue
        candidate = buffer + token
        fits = len(candidate) <= max_chars and (
            max_bytes is None or len(candidate.encode("utf-8")) <= max_bytes
        )
        if fits:
            buffer = candidate
            continue
        if buffer:
            chunks.extend(_hard_split(buffer, max_chars, max_bytes))
            buffer = ""
        if len(token) <= max_chars and (max_bytes is None or len(token.encode("utf-8")) <= max_bytes):
            buffer = token
            continue
        # Split overly long sentences, then hard-split the remainder.
        for sentence in re.split(r"(?<=[.!?。！？])\s*", token):
            if not sentence:
                continue
            candidate = buffer + sentence
            fits = len(candidate) <= max_chars and (
                max_bytes is None or len(candidate.encode("utf-8")) <= max_bytes
            )
            if fits:
                buffer = candidate
            else:
                if buffer:
                    chunks.extend(_hard_split(buffer, max_chars, max_bytes))
                    buffer = ""
                if len(sentence) <= max_chars and (
                    max_bytes is None or len(sentence.encode("utf-8")) <= max_bytes
                ):
                    buffer = sentence
                else:
                    chunks.extend(_hard_split(sentence, max_chars, max_bytes))
    if buffer:
        chunks.extend(_hard_split(buffer, max_chars, max_bytes))
    return chunks or [text]


def _translate_provider_text(
    provider: Provider,
    text: str,
    target: str,
    conn,
    now: datetime,
    env: dict,
) -> str:
    if not text:
        return ""
    if provider.limit is not None:
        used = _used_chars(conn, provider, now)
        if used >= provider.limit:
            raise TranslationError(f"{provider.label} 免费额度已用完", status=429, quota=True)
        if used + len(text) > provider.limit:
            raise TranslationError(f"{provider.label} 剩余额度不足以翻译整封邮件", status=429, quota=True)
    chunks = _chunk_text(text, provider.max_chars, provider.max_bytes)
    translated: list[str] = []
    for chunk in chunks:
        if not chunk:
            continue
        result = provider.translator(chunk, target, env)
        if not isinstance(result, str) or not result.strip():
            raise TranslationError(f"{provider.label} 返回了空内容")
        translated.append(result.strip())
        _record_usage(conn, provider, len(chunk), now)
    if not translated:
        raise TranslationError(f"{provider.label} 返回了空内容")
    return "\n".join(translated)


def translate_email(
    subject: str,
    body: str,
    target: str,
    *,
    conn=None,
    providers: list[Provider] | None = None,
    now: datetime | None = None,
    env: dict | None = None,
) -> TranslationResult:
    """Translate a subject/body pair using the first healthy provider."""
    if target not in TARGET_LABELS:
        raise TranslationError("不支持的目标语言。", status=400, fallback=False)
    if not str(subject or "").strip() and not str(body or "").strip():
        raise TranslationError("这封邮件没有可翻译的文本。", status=400, fallback=False)
    env = dict(os.environ if env is None else env)
    providers = build_providers(env) if providers is None else providers
    now = _local_now(now)
    attempts: list[dict] = []
    for provider in providers:
        if not _provider_ready(conn, provider, now):
            attempts.append({"provider": provider.id, "label": provider.label, "error": "额度用完/冷却中"})
            continue
        if provider.limit is not None:
            used = _used_chars(conn, provider, now)
            if used + len(subject) + len(body) > provider.limit:
                attempts.append({
                    "provider": provider.id,
                    "label": provider.label,
                    "error": "剩余额度不足以翻译整封邮件",
                })
                continue
        try:
            translated_subject = _translate_provider_text(provider, subject, target, conn, now, env)
            translated_body = _translate_provider_text(provider, body, target, conn, now, env)
            _record_success(conn, provider, now)
            return TranslationResult(
                subject=translated_subject,
                body=translated_body,
                provider=provider.id,
                provider_label=provider.label,
            )
        except TranslationError as exc:
            attempts.append({"provider": provider.id, "label": provider.label, "error": str(exc)})
            _record_failure(conn, provider, exc, now)
            if not exc.fallback:
                raise
    raise AllProvidersFailed(attempts)
