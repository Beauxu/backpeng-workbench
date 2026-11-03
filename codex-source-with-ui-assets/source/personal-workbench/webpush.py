"""Safe adapter for standard Web Push using the maintained pywebpush library."""
from __future__ import annotations

import base64
import ipaddress
import json
import os
import socket
import threading
from pathlib import Path
from urllib.parse import urlsplit

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from pywebpush import WebPushException, webpush
import requests

_VAPID_LOCK = threading.RLock()


def b64url_encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def b64url_decode(value: str) -> bytes:
    if not isinstance(value, str) or not value or len(value) > 8192:
        raise ValueError("Invalid base64url value.")
    if not all(character.isascii() and (character.isalnum() or character in "-_") for character in value):
        raise ValueError("Invalid base64url value.")
    try:
        return base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)
    except (ValueError, base64.binascii.Error) as exc:
        raise ValueError("Invalid base64url value.") from exc


def load_or_create_vapid_key(path: Path) -> ec.EllipticCurvePrivateKey:
    """Load this installation's stable VAPID key, creating it with private permissions."""
    with _VAPID_LOCK:
        return _load_or_create_vapid_key(path)


def _load_or_create_vapid_key(path: Path) -> ec.EllipticCurvePrivateKey:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        os.chmod(path.parent, 0o700)
    except OSError:
        pass
    try:
        key = serialization.load_pem_private_key(path.read_bytes(), password=None)
        if not isinstance(key, ec.EllipticCurvePrivateKey) or not isinstance(key.curve, ec.SECP256R1):
            raise ValueError("Stored VAPID key is not a P-256 private key.")
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass
        return key
    except FileNotFoundError:
        pass

    key = ec.generate_private_key(ec.SECP256R1())
    encoded = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        return _load_or_create_vapid_key(path)
    with os.fdopen(fd, "wb") as stream:
        stream.write(encoded)
        stream.flush()
        os.fsync(stream.fileno())
    return key


def public_key_bytes(private_key: ec.EllipticCurvePrivateKey) -> bytes:
    return private_key.public_key().public_bytes(
        serialization.Encoding.X962,
        serialization.PublicFormat.UncompressedPoint,
    )


def validate_subscription(endpoint: str, p256dh: str, auth: str) -> tuple[str, str, str]:
    """Validate subscription syntax and key material before storing it."""
    endpoint = validate_push_endpoint(endpoint, resolve=False)
    public_key = b64url_decode(p256dh)
    auth_secret = b64url_decode(auth)
    if len(public_key) != 65 or len(auth_secret) != 16:
        raise ValueError("Invalid Web Push subscription key lengths.")
    try:
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), public_key)
    except ValueError as exc:
        raise ValueError("Invalid Web Push subscription public key.") from exc
    return endpoint, p256dh, auth


def validate_push_endpoint(endpoint: str, *, resolve: bool = True) -> str:
    """Accept only public HTTPS push endpoints and reject local-network SSRF targets."""
    if not isinstance(endpoint, str) or not endpoint or len(endpoint) > 2048:
        raise ValueError("Invalid push endpoint.")
    parsed = urlsplit(endpoint)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.fragment:
        raise ValueError("Push endpoints must be HTTPS URLs without credentials or fragments.")
    if parsed.port not in (None, 443):
        raise ValueError("Push endpoint must use the standard HTTPS port.")
    host = parsed.hostname.rstrip(".").lower()
    if host in {"localhost", "localhost.localdomain"} or host.endswith(".local"):
        raise ValueError("Local push endpoints are not allowed.")
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        address = None
    if address is not None and not address.is_global:
        raise ValueError("Push endpoint must use a public address.")
    if resolve and address is None:
        try:
            resolved = {ipaddress.ip_address(item[4][0]) for item in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)}
        except OSError as exc:
            raise ValueError("Push endpoint host could not be resolved.") from exc
        if not resolved or any(not item.is_global for item in resolved):
            raise ValueError("Push endpoint must resolve only to public addresses.")
    return endpoint


class PushEndpointGone(Exception):
    """The provider says the subscription no longer exists (HTTP 404/410)."""


class _NoRedirectSession(requests.Session):
    def request(self, method, url, **kwargs):
        kwargs["allow_redirects"] = False
        return super().request(method, url, **kwargs)


def send_web_push(endpoint: str, p256dh: str, auth: str, payload: dict, vapid_key_path: Path) -> None:
    """Encrypt and send one notification; never follow provider redirects."""
    endpoint, p256dh, auth = validate_subscription(endpoint, p256dh, auth)
    validate_push_endpoint(endpoint, resolve=True)
    session = _NoRedirectSession()
    session.trust_env = False
    try:
        response = webpush(
            subscription_info={"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}},
            data=json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            vapid_private_key=str(vapid_key_path),
            vapid_claims={"sub": os.environ.get("WORKBENCH_VAPID_SUBJECT", "mailto:personal-workbench@example.com")},
            ttl=86400,
            timeout=8,
            requests_session=session,
        )
        if response.status_code in (404, 410):
            raise PushEndpointGone
        if response.status_code < 200 or response.status_code > 202:
            raise OSError(f"Push provider returned HTTP {response.status_code}.")
    except WebPushException as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status in (404, 410):
            raise PushEndpointGone from exc
        raise OSError(f"Push provider rejected a notification (HTTP {status or 'unknown'}).") from exc
    finally:
        session.close()
