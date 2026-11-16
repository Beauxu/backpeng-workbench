#!/usr/bin/env python3
"""EkkoHand hub — 服务器侧的「手」中转站。

职责：终端注册 / 一次性配对码 / 任务下发与结果回收 / 状态与审计。
传输：本机 HTTP（127.0.0.1），设备端用**长轮询**（2xx 即时返回，否则挂 25s）。
P1 刻意用长轮询而非 WSS：设备端只需要 python3 标准库，Mac 上开箱即跑，
不需要 pip install、不需要打包依赖。P2 若需要亚秒级响应再切 WSS。

零第三方依赖（仅标准库），部署只需 python3。

端点
  GET  /health                      健康与摘要
  GET  /terminals                   设备列表（状态、能力、最近活跃）
  POST /pair      {code,name,fp}     用一次性 6 位码换设备令牌
  POST /poll      {device_id,token}  设备取任务（长轮询）
  POST /result    {device_id,token,task_id,ok,result,error}
  POST /rpc       {device_id,method,params,timeout}  本机内部调用（hand_mcp 用）
  POST /newcode                      （重）生成配对码

安全：hub 只监听 127.0.0.1；设备令牌只存 sha256；审计写 state/audit.jsonl，
不含令牌与截图内容。
"""
from __future__ import annotations

import hashlib
import json
import os
import secrets
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
STATE_DIR = os.environ.get("HAND_STATE_DIR", os.path.join(HERE, "state"))
PORT = int(os.environ.get("HAND_HUB_PORT", "8770"))
HOST = os.environ.get("HAND_HUB_HOST", "127.0.0.1")
POLL_TIMEOUT = float(os.environ.get("HAND_POLL_TIMEOUT", "25"))
PAIR_TTL = 600.0  # 配对码 10 分钟有效


def _sha(tok: str) -> str:
    return hashlib.sha256(tok.encode()).hexdigest()


class Hub:
    def __init__(self) -> None:
        self.cond = threading.Condition()
        self.devices: dict[str, dict] = {}   # device_id -> meta
        self.queues: dict[str, list] = {}    # device_id -> [task]
        self.results: dict[str, dict] = {}   # task_id -> {ok,result,error,at}
        self.pair_code: str = ""
        self.pair_expires: float = 0.0
        self.devices_path = os.path.join(STATE_DIR, "devices.json")
        self.audit_path = os.path.join(STATE_DIR, "audit.jsonl")
        os.makedirs(STATE_DIR, exist_ok=True)
        self._load()
        self.rotate_pair_code()

    # ── 持久化 ────────────────────────────────────────────────
    def _load(self) -> None:
        try:
            data = json.load(open(self.devices_path, "r", encoding="utf-8"))
        except (OSError, ValueError):
            return
        for dev in data.get("devices", []):
            did = dev.get("device_id")
            if not did:
                continue
            self.devices[did] = {
                "device_id": did,
                "name": dev.get("name") or "未命名设备",
                "fingerprint": dev.get("fingerprint") or "",
                "token_hash": dev.get("token_hash") or "",
                "caps": dev.get("caps") or ["screenshot"],
                "kind": dev.get("kind") or "local",
                "created_at": dev.get("created_at") or time.time(),
                "last_seen": 0.0,
            }
            self.queues[did] = []

    def _save(self) -> None:
        payload = {"devices": [
            {k: v[k] for k in ("device_id", "name", "fingerprint", "token_hash", "caps", "kind", "created_at")}
            for v in self.devices.values()
        ]}
        tmp = self.devices_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=1)
        os.replace(tmp, self.devices_path)

    def audit(self, **fields) -> None:
        fields["ts"] = time.time()
        try:
            with open(self.audit_path, "a", encoding="utf-8") as fh:
                fh.write(json.dumps(fields, ensure_ascii=False) + "\n")
        except OSError:
            pass

    # ── 配对 ──────────────────────────────────────────────────
    def rotate_pair_code(self) -> str:
        with self.cond:
            self.pair_code = f"{secrets.randbelow(1000000):06d}"
            self.pair_expires = time.time() + PAIR_TTL
            return self.pair_code

    def pair(self, code: str, name: str, fingerprint: str, caps: list | None = None) -> dict:
        with self.cond:
            if not self.pair_code or time.time() > self.pair_expires:
                raise ValueError("配对码已过期，请让工作台重新生成")
            if str(code).strip() != self.pair_code:
                raise ValueError("配对码不正确")
            # 同指纹重复配对：复用设备，重置令牌（重装 .app 不会堆出僵尸设备）
            for dev in self.devices.values():
                if fingerprint and dev["fingerprint"] == fingerprint:
                    token = secrets.token_urlsafe(32)
                    dev["token_hash"] = _sha(token)
                    dev["name"] = name or dev["name"]
                    dev["last_seen"] = time.time()
                    if caps:
                        dev["caps"] = caps   # 升级后的 agent 会带来新能力
                    self._save()
                    self.audit(event="pair_reuse", device=dev["device_id"], name=dev["name"])
                    return {"device_id": dev["device_id"], "token": token, "reused": True}
            did = uuid.uuid4().hex[:12]
            token = secrets.token_urlsafe(32)
            self.devices[did] = {
                "device_id": did, "name": name or "未命名设备", "fingerprint": fingerprint,
                "token_hash": _sha(token), "caps": caps or ["screenshot"], "kind": "local",
                "created_at": time.time(), "last_seen": time.time(),
            }
            self.queues[did] = []
            self.pair_code = ""   # 一次性
            self._save()
            self.audit(event="pair_new", device=did, name=name)
            return {"device_id": did, "token": token, "reused": False}

    def check(self, device_id: str, token: str) -> dict:
        dev = self.devices.get(device_id)
        if not dev or not token or _sha(token) != dev["token_hash"]:
            raise PermissionError("设备未授权")
        return dev

    # ── 任务 ──────────────────────────────────────────────────
    def forget(self, device_id: str) -> dict:
        """解绑设备：令牌立即作废，排队任务一并丢弃。"""
        with self.cond:
            dev = self.devices.pop(device_id, None)
            if dev is None:
                raise KeyError("未知设备")
            self.queues.pop(device_id, None)
            self.cond.notify_all()
            self._save()
            self.audit(event="forget", device=device_id, name=dev.get("name"))
        return {"ok": True, "device_id": device_id, "name": dev.get("name")}

    def rename(self, device_id: str, name: str) -> dict:
        name = (name or "").strip()[:60]
        if not name:
            raise ValueError("设备名不能为空")
        with self.cond:
            dev = self.devices.get(device_id)
            if dev is None:
                raise KeyError("未知设备")
            dev["name"] = name
            self._save()
            self.audit(event="rename", device=device_id, name=name)
        return {"ok": True, "device_id": device_id, "name": name}

    def list_terminals(self) -> list[dict]:
        now = time.time()
        out = []
        with self.cond:
            for dev in self.devices.values():
                idle = now - (dev["last_seen"] or 0)
                out.append({
                    "device_id": dev["device_id"],
                    "name": dev["name"],
                    "kind": dev["kind"],
                    "caps": dev["caps"],
                    "status": "online" if idle <= 90 else "offline",
                    "last_seen": dev["last_seen"],
                    "idle_seconds": round(idle, 1),
                })
        return out

    def sync_caps(self, device_id: str, caps: list) -> dict:
        """心跳上报的能力：只在真的变了才写盘，避免每 25 秒刷一次 devices.json。"""
        clean = [str(c).strip()[:40] for c in (caps or []) if str(c).strip()][:64]
        if not clean:
            raise ValueError("caps 不能为空")
        with self.cond:
            dev = self.devices.get(device_id)
            if dev is None:
                raise KeyError("未知设备")
            if list(dev.get("caps") or []) == clean:
                return {"ok": True, "device_id": device_id, "changed": False}
            dev["caps"] = clean
            self._save()
            self.audit(event="caps_refresh", device=device_id, caps=len(clean))
        return {"ok": True, "device_id": device_id, "changed": True, "caps": clean}

    def enqueue(self, device_id: str, method: str, params: dict, timeout: float) -> dict:
        task_id = uuid.uuid4().hex[:12]
        with self.cond:
            dev = self.devices.get(device_id)
            if not dev:
                raise KeyError(f"未知设备 {device_id}")
            if time.time() - (dev["last_seen"] or 0) > 90:
                raise TimeoutError(f"设备「{dev['name']}」离线，未下发")
            self.queues.setdefault(device_id, []).append({"task_id": task_id, "method": method, "params": params})
            self.cond.notify_all()
            print(f"[hub] enqueue {task_id} {method} -> {device_id} (queue={len(self.queues[device_id])})", file=__import__('sys').stderr, flush=True)
        deadline = time.time() + max(5.0, min(timeout, 120.0))
        with self.cond:
            while task_id not in self.results:
                remain = deadline - time.time()
                if remain <= 0:
                    self.audit(event="task_timeout", device=device_id, method=method, task=task_id)
                    raise TimeoutError(f"设备「{dev['name']}」在 {timeout:.0f}s 内未返回结果")
                self.cond.wait(min(remain, 5.0))
            res = self.results.pop(task_id)
        self.audit(event="task", device=device_id, method=method, task=task_id, ok=res["ok"])
        return res

    def take(self, device_id: str, wait: float) -> dict | None:
        deadline = time.time() + wait
        with self.cond:
            q = self.queues.setdefault(device_id, [])
            while not q:
                remain = deadline - time.time()
                if remain <= 0:
                    return None
                self.cond.wait(min(remain, 5.0))
            task = q.pop(0)
            print(f"[hub] take {task['task_id']} by {device_id}", file=__import__('sys').stderr, flush=True)
            return task

    def requeue(self, device_id: str, task: dict) -> None:
        """任务已被 take 出队、但响应没送达设备（连接早断）——放回队首，别让它消失。"""
        with self.cond:
            if task.get("task_id") in self.results:
                return
            self.queues.setdefault(device_id, []).insert(0, task)
            self.cond.notify_all()
            print(f"[hub] requeue {task.get('task_id')} -> {device_id}", file=__import__('sys').stderr, flush=True)

    def submit(self, device_id: str, task_id: str, ok: bool, result=None, error=None) -> None:
        with self.cond:
            self.results[task_id] = {"ok": bool(ok), "result": result, "error": error, "at": time.time()}
            self.cond.notify_all()
            print(f"[hub] submit {task_id} ok={ok}", file=__import__('sys').stderr, flush=True)


HUB = Hub()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "EkkoHandHub/0.1"
    timeout = 120          # 僵尸连接最多占线程 2 分钟

    def log_message(self, fmt, *args):  # 静音：日志走 audit + stderr
        pass

    # ── 工具 ──────────────────────────────────────────────────
    def _json(self, code: int, obj) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)

    def _empty(self, code: int) -> None:
        self.send_response(code)
        self.send_header("Content-Length", "0")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True

    def _body(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0:
            return {}
        raw = self.rfile.read(n)
        try:
            return json.loads(raw.decode("utf-8"))
        except ValueError:
            return {}

    # ── 路由 ──────────────────────────────────────────────────
    def do_GET(self) -> None:
        path = self.path.split("?")[0]
        if path == "/health":
            return self._json(200, {"ok": True, "devices": len(HUB.devices),
                                    "online": sum(1 for t in HUB.list_terminals() if t["status"] == "online")})
        if path == "/terminals":
            return self._json(200, {"terminals": HUB.list_terminals()})
        if path == "/paircode":
            return self._json(200, {"code": HUB.pair_code,
                                    "expires_in": max(0, round(HUB.pair_expires - time.time()))})
        return self._json(404, {"error": "not found"})

    def do_DELETE(self) -> None:
        path = self.path.split("?")[0]
        if path.startswith("/devices/"):
            did = path[len("/devices/"):]
            try:
                return self._json(200, HUB.forget(did))
            except KeyError as exc:
                return self._json(404, {"error": exc.args[0] if exc.args else "未知设备"})
        return self._json(404, {"error": "not found"})

    def do_POST(self) -> None:
        path = self.path.split("?")[0]
        data = self._body()
        try:
            if path == "/pair":
                res = HUB.pair(data.get("code", ""), data.get("name", ""), data.get("fingerprint", ""), data.get("caps"))
                return self._json(200, res)
            if path == "/newcode":
                # 换码也要带 expires_in，否则前端算出「0 分钟后失效」
                code = HUB.rotate_pair_code()
                return self._json(200, {"code": code,
                                        "expires_in": max(0, round(HUB.pair_expires - time.time()))})
            if path == "/rename":
                return self._json(200, HUB.rename(data.get("device_id", ""), data.get("name", "")))
            if path == "/caps":
                return self._json(200, HUB.sync_caps(data.get("device_id", ""), data.get("caps") or []))
            if path == "/poll":
                dev = HUB.check(data.get("device_id", ""), data.get("token", ""))
                dev["last_seen"] = time.time()
                # 老 agent 不带 caps，带了就以心跳为准：升级 .app 后无需重新配对也能刷新能力表。
                reported = data.get("caps")
                if isinstance(reported, list) and reported:
                    try:
                        HUB.sync_caps(dev["device_id"], reported)
                    except (ValueError, KeyError):
                        pass
                task = HUB.take(dev["device_id"], min(float(data.get("wait") or POLL_TIMEOUT), 60.0))
                if task is None:
                    return self._empty(204)
                try:
                    return self._json(200, task)
                except (BrokenPipeError, ConnectionResetError):
                    HUB.requeue(dev["device_id"], task)
                    raise
            if path == "/result":
                dev = HUB.check(data.get("device_id", ""), data.get("token", ""))
                dev["last_seen"] = time.time()
                HUB.submit(dev["device_id"], data.get("task_id", ""),
                           data.get("ok", False), data.get("result"), data.get("error"))
                return self._json(200, {"ok": True})
            if path == "/rpc":
                # 仅本机调用（hand_mcp）；hub 只绑 127.0.0.1
                res = HUB.enqueue(data.get("device_id", ""), data.get("method", ""),
                                  data.get("params") or {}, float(data.get("timeout") or 30))
                return self._json(200, res)
            return self._json(404, {"error": "not found"})
        except PermissionError as exc:
            return self._json(401, {"error": str(exc)})
        except ValueError as exc:
            return self._json(400, {"error": str(exc)})
        except KeyError as exc:
            return self._json(404, {"error": str(exc).strip("'\"")})
        except TimeoutError as exc:
            return self._json(504, {"error": str(exc)})
        except Exception as exc:  # noqa: BLE001 — 兜底，别让 hub 死
            return self._json(500, {"error": f"{type(exc).__name__}: {exc}"})


def main() -> None:
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    srv.daemon_threads = True
    print(f"ekko-hand hub listening on http://{HOST}:{PORT}", flush=True)
    print(f"pair code: {HUB.pair_code} (10 分钟内有效)", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()