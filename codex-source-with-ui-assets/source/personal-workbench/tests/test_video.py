import contextlib
import importlib.util
import json
import sqlite3
import sys
from pathlib import Path

import pytest

import back_host


def _load_video_server():
    mod_path = Path("modules/video/server.py").resolve()
    spec = importlib.util.spec_from_file_location("video_server_under_test", mod_path)
    module = importlib.util.module_from_spec(spec)
    sys.modules["video_server_under_test"] = module
    spec.loader.exec_module(module)
    return module


class VideoHarness:
    def __init__(self, tmp_path):
        self.root = Path(tmp_path)
        self.ws = self.root / "ws"
        self.ws.mkdir(parents=True, exist_ok=True)
        self.db_path = self.ws / "workbench.db"
        with self.connect() as conn:
            conn.execute(
                "CREATE TABLE IF NOT EXISTS identities(id INTEGER PRIMARY KEY AUTOINCREMENT, "
                "name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT 'spark', "
                "color TEXT NOT NULL DEFAULT 'violet', weekly_goal INTEGER NOT NULL DEFAULT 3, "
                "module_id TEXT NOT NULL DEFAULT 'identity', created_at TEXT NOT NULL)"
            )
            conn.execute("INSERT INTO identities(id,name,created_at) VALUES(1,'学习者','2026-01-01T00:00:00Z')")
            conn.execute("INSERT INTO identities(id,name,created_at) VALUES(2,'另一个身份','2026-01-01T00:00:00Z')")
        self.host = back_host.BackPluginHost(Path("modules"), self.connect, workspace_dir=lambda: self.ws)
        self.host.start()
        self.user = {"id": 1, "username": "tester", "role": "admin"}

    @contextlib.contextmanager
    def connect(self):
        conn = sqlite3.connect(str(self.db_path), timeout=8)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def call(self, method, path, body=None, query=None, expect_ok=True):
        response = self.host.dispatch("video", method, path, body=body, query=query, user=self.user)
        raw = response.body
        if isinstance(raw, (dict, list)):
            data = raw
        elif isinstance(raw, (str, bytes, bytearray)):
            try:
                data = json.loads(raw)
            except ValueError:
                data = {"text": raw}
        else:
            data = {"text": raw}
        if expect_ok:
            assert 200 <= response.status < 300, (response.status, data)
        return response.status, data

    def close(self):
        self.host.shutdown()


@pytest.fixture
def video(tmp_path):
    harness = VideoHarness(tmp_path)
    record = harness.host.plugins.get("video")
    assert record is not None, "video 插件未被 back_host 发现"
    assert getattr(record, "status", "") not in ("invalid",), getattr(record, "error", "")
    harness.server = record.module
    try:
        yield harness
    finally:
        harness.close()


SAMPLE_SEARCH = {
    "code": 1,
    "total": 1,
    "list": [
        {
            "vod_id": 42,
            "vod_name": "测试影片",
            "vod_pic": "https://img.example/42.jpg",
            "vod_remarks": "HD",
            "vod_year": "2024",
            "type_name": "剧情",
            "vod_score": "8.1",
            "vod_play_from": "线路A$$$线路B",
            "vod_play_url": "第1集$https://cdn.example/1.m3u8#第2集$https://cdn.example/2.m3u8$$$第1集$https://b.example/1.m3u8",
            "vod_content": "<p>一段简介</p>",
        }
    ],
}

SAMPLE_DETAIL = {
    "code": 1,
    "list": [
        {
            "vod_id": 42,
            "vod_name": "测试影片",
            "vod_pic": "https://img.example/42.jpg",
            "vod_remarks": "HD",
            "vod_year": "2024",
            "type_name": "剧情",
            "vod_play_from": "线路A$$$线路B",
            "vod_play_url": "第1集$https://cdn.example/1.m3u8#第2集$https://cdn.example/2.m3u8$$$第1集$https://b.example/1.m3u8",
            "vod_content": "<p>一段简介</p>",
            "vod_area": "大陆",
            "vod_actor": "演员甲",
        }
    ],
}


def _patch_remote(video, monkeypatch, payload=None):
    """Patch the network layer so tests never touch the internet."""
    calls = []

    def fake_read_json(url):
        calls.append(url)
        return payload if payload is not None else SAMPLE_SEARCH

    monkeypatch.setattr(video.server, "_read_json", fake_read_json)
    monkeypatch.setattr(video.server, "_validate_url", lambda url: url)
    return calls


def test_manifest_and_routes(video):
    status, data = video.call("GET", "/v1/sources", query={"identity_id": "1"})
    assert status == 200 and data["ok"] is True and data["items"] == []


def test_source_crud(video, monkeypatch):
    _patch_remote(video, monkeypatch)
    status, data = video.call("POST", "/v1/sources", body={
        "identity_id": 1, "name": "测试源", "api_url": "https://api.example/vod/",
    })
    assert status == 200
    sid = data["item"]["id"]
    assert data["item"]["name"] == "测试源"

    # duplicate api_url rejected
    status, data = video.call("POST", "/v1/sources", body={
        "identity_id": 1, "name": "重复", "api_url": "https://api.example/vod/",
    }, expect_ok=False)
    assert status == 409

    status, data = video.call("GET", "/v1/sources", query={"identity_id": "1"})
    assert len(data["items"]) == 1

    # other identity does not see it
    status, data = video.call("GET", "/v1/sources", query={"identity_id": "2"})
    assert data["items"] == []

    status, data = video.call("PUT", f"/v1/sources/{sid}", body={"identity_id": 1, "name": "改名后"})
    assert data["item"]["name"] == "改名后"

    # other identity cannot rename
    status, data = video.call("PUT", f"/v1/sources/{sid}", body={"identity_id": 2, "name": "x"}, expect_ok=False)
    assert status == 404

    status, data = video.call("DELETE", f"/v1/sources/{sid}", query={"identity_id": "1"})
    assert status == 200
    status, data = video.call("GET", "/v1/sources", query={"identity_id": "1"})
    assert data["items"] == []


def test_parse_play_lines(video):
    lines = video.server.parse_play_lines(
        "线路A$$$线路B",
        "第1集$https://a/1.m3u8#第2集$https://a/2.m3u8$$$第1集$https://b/1.m3u8",
    )
    assert [line["name"] for line in lines] == ["线路A", "线路B"]
    assert lines[0]["episodes"][1] == {"name": "第2集", "url": "https://a/2.m3u8"}
    assert lines[1]["episodes"][0]["url"] == "https://b/1.m3u8"


def test_search_and_detail(video, monkeypatch):
    _patch_remote(video, monkeypatch)
    video.call("POST", "/v1/sources", body={
        "identity_id": 1, "name": "测试源", "api_url": "https://api.example/vod/",
    })
    status, data = video.call("GET", "/v1/search", query={"identity_id": "1", "wd": "测试"})
    assert status == 200
    assert len(data["items"]) == 1
    item = data["items"][0]
    assert item["vod_id"] == "42" and item["name"] == "测试影片"
    assert item["source_name"] == "测试源"

    # detail returns parsed lines
    status, data = video.call("GET", "/v1/detail", query={
        "identity_id": "1", "source_id": str(item["source_id"]), "vod_id": "42",
    })
    assert status == 200
    lines = data["item"]["lines"]
    assert len(lines) == 2
    assert lines[0]["episodes"][0]["url"] == "https://cdn.example/1.m3u8"

    # search without keyword returns empty and does not call remote
    status, data = video.call("GET", "/v1/search", query={"identity_id": "1"})
    assert data["items"] == []


def test_recommend_latest_and_classes(video, monkeypatch):
    calls = []

    def fake_read_json(url):
        calls.append(url)
        return {
            **SAMPLE_SEARCH,
            "class": [
                {"type_id": 1, "type_pid": 0, "type_name": "电影片"},
                {"type_id": 2, "type_pid": 0, "type_name": "连续剧"},
                {"type_id": 6, "type_pid": 1, "type_name": "动作片"},
            ],
        }

    monkeypatch.setattr(video.server, "_read_json", fake_read_json)
    monkeypatch.setattr(video.server, "_validate_url", lambda url: url)
    video.call("POST", "/v1/sources", body={
        "identity_id": 1, "name": "测试源", "api_url": "https://api.example/vod/",
    })

    status, data = video.call("GET", "/v1/recommend", query={"identity_id": "1"})
    assert status == 200
    assert data["items"][0]["vod_id"] == "42" and data["items"][0]["name"] == "测试影片"
    assert [c["type_id"] for c in data["classes"]] == ["1", "2", "6"]
    assert [c["type_name"] for c in data["classes"]] == ["电影片", "连续剧", "动作片"]
    assert "ac=list" in calls[0] and "pg=1" in calls[0]

    status, data = video.call("GET", "/v1/recommend", query={"identity_id": "1", "type_id": "2"})
    assert status == 200 and "t=2" in calls[-1]

    # identity isolation: no sources -> empty, no remote call
    before = len(calls)
    status, data = video.call("GET", "/v1/recommend", query={"identity_id": "2"})
    assert data["items"] == [] and data["classes"] == [] and len(calls) == before


SAMPLE_M3U = """#EXTM3U
#EXTINF:-1 tvg-id="a.us" tvg-logo="https://img.example/a.png" group-title="News",Alpha News
https://cdn.example/a.m3u8
#EXTINF:-1 tvg-id="b.cn" tvg-logo="https://img.example/b.png" group-title="Movies",Beta Movies
https://cdn.example/b.m3u8
#EXTINF:-1 group-title="News",Alpha Two
https://cdn.example/c.m3u8
"""


def test_live_channels_parse_filter_and_paging(video, monkeypatch):
    monkeypatch.setattr(video.server, "_live_fetch", lambda url: video.server._live_parse_m3u(SAMPLE_M3U))
    status, data = video.call("GET", "/v1/live/channels", query={"identity_id": "1"})
    assert status == 200 and len(data["items"]) == 3
    assert data["items"][0]["name"] == "Alpha News" and data["items"][0]["group"] == "News"
    assert data["items"][0]["logo"] == "https://img.example/a.png"
    assert data["items"][0]["url"] == "https://cdn.example/a.m3u8"
    groups = {g["name"]: g["count"] for g in data["groups"]}
    assert groups == {"News": 2, "Movies": 1}

    status, data = video.call("GET", "/v1/live/channels", query={"identity_id": "1", "group": "News"})
    assert [i["name"] for i in data["items"]] == ["Alpha News", "Alpha Two"]

    status, data = video.call("GET", "/v1/live/channels", query={"identity_id": "1", "q": "beta"})
    assert [i["name"] for i in data["items"]] == ["Beta Movies"]

    status, data = video.call("GET", "/v1/live/lists")
    assert status == 200 and len(data["items"]) == 2

    status, data = video.call("GET", "/v1/live/channels", query={"identity_id": "2", "playlist": "https://evil.example/x.m3u"}, expect_ok=False)
    assert status == 400


def test_live_proxy_rewrites_relative_urls(video, monkeypatch):
    captured = {}
    def fake_read_url(url, **kwargs):
        captured["url"] = url
        return b"#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\nseg-1.ts\n", "application/vnd.apple.mpegurl"
    monkeypatch.setattr(video.server, "_read_url", fake_read_url)
    monkeypatch.setattr(video.server, "_validate_url", lambda url: url)
    resp = video.host.dispatch("video", "GET", "/v1/live/proxy", query={"url": "https://cdn.example/live/stream.m3u8"}, user=video.user)
    text = resp.body if isinstance(resp.body, str) else str(resp.body)
    assert "/api/plugins/video/v1/live/proxy?url=https%3A%2F%2Fcdn.example%2Flive%2Fseg-1.ts" in text
    assert "/api/plugins/video/v1/live/proxy?url=https%3A%2F%2Fcdn.example%2Flive%2Fkey.bin" in text
    assert captured["url"] == "https://cdn.example/live/stream.m3u8"


def test_play_proxy_aliases_live_proxy(video, monkeypatch):
    captured = {}

    def fake_read_url(url, **kwargs):
        captured["url"] = url
        return b"#EXTM3U\n#EXTINF:5,\nseg-1.ts\n", "application/vnd.apple.mpegurl"

    monkeypatch.setattr(video.server, "_read_url", fake_read_url)
    monkeypatch.setattr(video.server, "_validate_url", lambda url: url)
    resp = video.host.dispatch("video", "GET", "/v1/play/proxy",
                               query={"url": "https://cdn.example/vod/index.m3u8"}, user=video.user)
    text = resp.body if isinstance(resp.body, str) else str(resp.body)
    assert "/api/plugins/video/v1/live/proxy?url=https%3A%2F%2Fcdn.example%2Fvod%2Fseg-1.ts" in text
    assert captured["url"] == "https://cdn.example/vod/index.m3u8"


def test_history_roundtrip(video):
    payload = {
        "identity_id": 1, "source_id": 7, "source_name": "源", "vod_id": "42",
        "vod_name": "测试影片", "vod_pic": "https://img/42.jpg",
        "line_name": "线路A", "line_index": 0, "episode_name": "第2集",
        "episode_index": 1, "episode_url": "https://cdn.example/2.m3u8",
        "progress_seconds": 123.5, "duration_seconds": 2400,
    }
    status, data = video.call("POST", "/v1/history", body=payload)
    assert status == 200

    status, data = video.call("GET", "/v1/history", query={"identity_id": "1"})
    assert len(data["items"]) == 1
    row = data["items"][0]
    assert row["vod_id"] == "42" and row["progress_seconds"] == 123.5
    assert row["episode_index"] == 1

    # updating keeps one row
    payload["progress_seconds"] = 300
    video.call("POST", "/v1/history", body=payload)
    status, data = video.call("GET", "/v1/history", query={"identity_id": "1"})
    assert len(data["items"]) == 1 and data["items"][0]["progress_seconds"] == 300

    # identity isolation
    status, data = video.call("GET", "/v1/history", query={"identity_id": "2"})
    assert data["items"] == []

    status, data = video.call("DELETE", "/v1/history", query={
        "identity_id": "1", "vod_id": "42", "source_id": "7",
    })
    assert status == 200
    status, data = video.call("GET", "/v1/history", query={"identity_id": "1"})
    assert data["items"] == []


def test_import_tvbox(video, monkeypatch):
    tvbox_payload = {
        "sites": [
            {"key": "a", "name": "站A", "type": 3, "api": "https://a.example/api.php/provide/vod/"},
            {"key": "b", "name": "站B", "type": 3, "api": "https://b.example/api.php/provide/vod/"},
            {"key": "c", "name": "解析", "type": 3, "api": "https://c.example/json.php?url="},
            {"key": "d", "name": "缺", "type": 3},
        ]
    }
    monkeypatch.setattr(video.server, "_read_json", lambda url: tvbox_payload)
    monkeypatch.setattr(video.server, "_validate_url", lambda url: url)
    status, data = video.call("POST", "/v1/sources/import-tvbox", body={
        "identity_id": 1, "url": "https://tvbox.example/config.json",
    })
    assert status == 200
    assert sorted(item["name"] for item in data["added"]) == sorted(["站A", "站B"])
    assert data["skipped"] == 0

    # importing again skips everything
    status, data = video.call("POST", "/v1/sources/import-tvbox", body={
        "identity_id": 1, "url": "https://tvbox.example/config.json",
    })
    assert data["added"] == [] and data["skipped"] == 2


def test_proxy_rewrites_relative_segments(video, monkeypatch):
    body = b"#EXTM3U\n#EXTINF:10,\nseg-1.ts\nhttps://other.example/seg-2.ts\n"

    def fake_read_url(url, **kwargs):
        return body, "application/vnd.apple.mpegurl"

    monkeypatch.setattr(video.server, "_read_url", fake_read_url)
    monkeypatch.setattr(video.server, "_validate_url", lambda url: url)
    # proxy returns PluginHttpResponse; capture through host dispatch
    response = video.host.dispatch(
        "video", "GET", "/v1/proxy",
        query={"url": "https://cdn.example/hls/index.m3u8"},
        user=video.user,
    )
    assert response.status == 200
    text = response.body if isinstance(response.body, str) else (response.body["text"] if isinstance(response.body, dict) else response.body.decode())
    assert "https://cdn.example/hls/seg-1.ts" in text
    assert "https://other.example/seg-2.ts" in text


def test_live_proxy_returns_raw_binary_segments(video, monkeypatch):
    payload = b"\x47\x40\x11\x16\x00\x42\xf0\x25" + bytes(range(200))
    monkeypatch.setattr(video.server, "_read_url", lambda url, **kwargs: (payload, "video/mp2t"))
    monkeypatch.setattr(video.server, "_validate_url", lambda url: url)
    response = video.host.dispatch(
        "video", "GET", "/v1/live/proxy",
        query={"url": "https://cdn.example/live/seg-1.ts"},
        user=video.user,
    )
    assert response.status == 200
    assert isinstance(response.body, (bytes, bytearray))
    assert bytes(response.body) == payload


def test_rejects_private_host(video, monkeypatch):
    monkeypatch.setattr(video.server, "_host_is_public", lambda host: False)
    with pytest.raises(back_host.PluginHttpError):
        video.server._validate_url("http://127.0.0.1:8080/x")
