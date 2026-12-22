"""BACK/3 study core plugin: question bank, practice, exams, wrong book, FSRS review.

All data is scoped by identity_id and stored in the workspace SQLite database.
Routes are mounted by back_host under /api/plugins/study/v1/...
"""
from __future__ import annotations

import hashlib
import json
import random
import re
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import back_host

_VENDOR = Path(__file__).resolve().parent / "_vendor"
if str(_VENDOR) not in sys.path:
    sys.path.insert(0, str(_VENDOR))

try:
    from fsrs import Card as FSRSCard, Rating, Scheduler
except Exception as exc:  # pragma: no cover - surfaced when scheduling is used
    FSRSCard = None
    Rating = None
    Scheduler = None
    _FSRS_IMPORT_ERROR = str(exc)
else:
    _FSRS_IMPORT_ERROR = ""

SCHEMA_VERSION = 1
QUESTION_TYPES = (
    "single_choice", "multiple_choice", "true_false",
    "fill_blank", "short_answer", "essay", "cloze",
)
CHOICE_TYPES = ("single_choice", "multiple_choice")
CARD_TYPES = ("qa", "cloze", "choice")
RATINGS = {"again": 1, "hard": 2, "good": 3, "easy": 4, "1": 1, "2": 2, "3": 3, "4": 4}
TYPE_ALIASES = {
    "single": "single_choice", "single_choice": "single_choice", "单选": "single_choice", "单选题": "single_choice",
    "multiple": "multiple_choice", "multiple_choice": "multiple_choice", "多选": "multiple_choice", "多选题": "multiple_choice",
    "true_false": "true_false", "truefalse": "true_false", "judge": "true_false", "判断": "true_false", "判断题": "true_false",
    "fill": "fill_blank", "fill_blank": "fill_blank", "填空": "fill_blank", "填空题": "fill_blank",
    "short": "short_answer", "short_answer": "short_answer", "简答": "short_answer", "简答题": "short_answer",
    "essay": "essay", "论述": "essay", "论述题": "essay", "问答": "essay",
    "cloze": "cloze", "完形": "cloze", "cloze_test": "cloze",
}

_fsrs_scheduler = None


def _scheduler():
    global _fsrs_scheduler
    if _fsrs_scheduler is None:
        if Scheduler is None:
            raise back_host.PluginHttpError(500, "FSRS 调度器不可用: " + _FSRS_IMPORT_ERROR)
        _fsrs_scheduler = Scheduler(enable_fuzzing=False)
    return _fsrs_scheduler


def migrate(ctx, conn):
    if True:
        _ddl = """
            CREATE TABLE IF NOT EXISTS study_questions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                identity_id INTEGER NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
                external_id TEXT NOT NULL DEFAULT '',
                question_type TEXT NOT NULL,
                stem_json TEXT NOT NULL,
                options_json TEXT NOT NULL DEFAULT '[]',
                answer_json TEXT NOT NULL,
                explanation TEXT NOT NULL DEFAULT '',
                rubric_json TEXT NOT NULL DEFAULT '{}',
                tags_json TEXT NOT NULL DEFAULT '[]',
                difficulty INTEGER NOT NULL DEFAULT 3,
                status TEXT NOT NULL DEFAULT 'active',
                source_json TEXT NOT NULL DEFAULT '{}',
                schema_version INTEGER NOT NULL DEFAULT 1,
                checksum TEXT NOT NULL,
                version INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_study_questions_identity
                ON study_questions(identity_id, status, updated_at DESC);
            CREATE UNIQUE INDEX IF NOT EXISTS idx_study_questions_external
                ON study_questions(identity_id, external_id) WHERE external_id <> '';
            CREATE INDEX IF NOT EXISTS idx_study_questions_checksum
                ON study_questions(identity_id, checksum);
            CREATE TABLE IF NOT EXISTS study_question_versions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                question_id INTEGER NOT NULL REFERENCES study_questions(id) ON DELETE CASCADE,
                version INTEGER NOT NULL,
                payload_json TEXT NOT NULL,
                checksum TEXT NOT NULL,
                created_at TEXT NOT NULL,
                UNIQUE(question_id, version)
            );
            CREATE TABLE IF NOT EXISTS study_wrong_book (
                identity_id INTEGER NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
                question_id INTEGER NOT NULL REFERENCES study_questions(id) ON DELETE CASCADE,
                wrong_count INTEGER NOT NULL DEFAULT 1,
                last_wrong_at TEXT NOT NULL,
                resolved_at TEXT,
                updated_at TEXT NOT NULL,
                PRIMARY KEY(identity_id, question_id)
            );
            CREATE TABLE IF NOT EXISTS study_decks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                identity_id INTEGER NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
                external_id TEXT NOT NULL DEFAULT '',
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS idx_study_decks_external
                ON study_decks(identity_id, external_id) WHERE external_id <> '';
            CREATE TABLE IF NOT EXISTS study_cards (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                deck_id INTEGER NOT NULL REFERENCES study_decks(id) ON DELETE CASCADE,
                identity_id INTEGER NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
                card_type TEXT NOT NULL DEFAULT 'qa',
                front TEXT NOT NULL,
                back TEXT NOT NULL DEFAULT '',
                options_json TEXT NOT NULL DEFAULT '[]',
                source_question_id INTEGER REFERENCES study_questions(id) ON DELETE SET NULL,
                external_id TEXT NOT NULL DEFAULT '',
                checksum TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'active',
                reps INTEGER NOT NULL DEFAULT 0,
                lapses INTEGER NOT NULL DEFAULT 0,
                fsrs_json TEXT NOT NULL DEFAULT '',
                due_at TEXT NOT NULL,
                last_review_at TEXT,
                last_rating INTEGER,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_study_cards_due ON study_cards(identity_id, status, due_at);
            CREATE INDEX IF NOT EXISTS idx_study_cards_deck ON study_cards(deck_id, due_at);
            CREATE UNIQUE INDEX IF NOT EXISTS idx_study_cards_external
                ON study_cards(deck_id, external_id) WHERE external_id <> '';
            CREATE TABLE IF NOT EXISTS study_reviews (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                identity_id INTEGER NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
                card_id INTEGER NOT NULL REFERENCES study_cards(id) ON DELETE CASCADE,
                rating INTEGER NOT NULL,
                duration_ms INTEGER NOT NULL DEFAULT 0,
                reviewed_at TEXT NOT NULL,
                prev_json TEXT NOT NULL,
                next_json TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_study_reviews_card ON study_reviews(card_id, reviewed_at DESC);
            CREATE TABLE IF NOT EXISTS study_exam_templates (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                identity_id INTEGER NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                spec_json TEXT NOT NULL DEFAULT '{}',
                version INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_study_templates_identity ON study_exam_templates(identity_id, updated_at DESC);
            CREATE TABLE IF NOT EXISTS study_attempts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                identity_id INTEGER NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
                kind TEXT NOT NULL,
                ref_type TEXT NOT NULL DEFAULT '',
                ref_id INTEGER,
                title TEXT NOT NULL DEFAULT '',
                mode TEXT NOT NULL DEFAULT '',
                config_json TEXT NOT NULL DEFAULT '{}',
                status TEXT NOT NULL DEFAULT 'active',
                started_at TEXT NOT NULL,
                ends_at TEXT,
                submitted_at TEXT,
                score REAL NOT NULL DEFAULT 0,
                max_score REAL NOT NULL DEFAULT 0,
                meta_json TEXT NOT NULL DEFAULT '{}'
            );
            CREATE INDEX IF NOT EXISTS idx_study_attempts_identity ON study_attempts(identity_id, kind, started_at DESC);
            CREATE TABLE IF NOT EXISTS study_attempt_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                attempt_id INTEGER NOT NULL REFERENCES study_attempts(id) ON DELETE CASCADE,
                question_id INTEGER NOT NULL,
                question_version INTEGER NOT NULL DEFAULT 1,
                position INTEGER NOT NULL,
                max_score REAL NOT NULL DEFAULT 1,
                payload_json TEXT NOT NULL,
                solution_json TEXT NOT NULL DEFAULT '{}',
                answer_json TEXT,
                correct INTEGER,
                score REAL,
                pending INTEGER NOT NULL DEFAULT 0,
                time_ms INTEGER NOT NULL DEFAULT 0,
                flagged INTEGER NOT NULL DEFAULT 0,
                answered_at TEXT,
                UNIQUE(attempt_id, position)
            );
            CREATE INDEX IF NOT EXISTS idx_study_attempt_items_attempt ON study_attempt_items(attempt_id, position);
        """
        for _stmt in _ddl.split(";"):
            if _stmt.strip():
                conn.execute(_stmt)


# ------------------------------------------------------------------ helpers
def _now():
    return datetime.now(timezone.utc)


def _iso(dt):
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _parse_iso(value):
    if not value:
        return None
    text = str(value).strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _dumps(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _loads(value, default=None):
    if value in (None, ""):
        return {} if default is None else default
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return {} if default is None else default


def _body(request):
    body = request.body
    if body is None:
        return {}
    if not isinstance(body, dict):
        raise back_host.PluginHttpError(400, "请求体必须是 JSON 对象。")
    return body


def _db(ctx):
    db = ctx.back.get("db")
    if db is None:
        raise back_host.PluginHttpError(500, "数据库服务不可用。")
    return db


def _int(value, field="id", *, required=False, minimum=None, maximum=None):
    if value is None or value == "":
        if required:
            raise back_host.PluginHttpError(400, f"{field} 不能为空。")
        return None
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise back_host.PluginHttpError(400, f"{field} 必须是整数。")
    if minimum is not None and number < minimum:
        raise back_host.PluginHttpError(400, f"{field} 不能小于 {minimum}。")
    if maximum is not None and number > maximum:
        raise back_host.PluginHttpError(400, f"{field} 不能大于 {maximum}。")
    return number


def _identity(ctx, db, source, *, required=True):
    raw = source.get("identity_id") if isinstance(source, dict) else source
    identity_id = _int(raw, "identity_id", required=required)
    if identity_id is None:
        return None
    row = db.query("SELECT id FROM identities WHERE id=?", (identity_id,))
    if not row:
        raise back_host.PluginHttpError(404, "身份不存在。")
    return identity_id


def _question_type(value):
    key = str(value or "").strip().lower()
    canonical = TYPE_ALIASES.get(key)
    if not canonical:
        raise back_host.PluginHttpError(400, f"不支持的题型: {value!r}。可用题型: {', '.join(QUESTION_TYPES)}")
    return canonical


def _clean_tags(value):
    if value is None:
        return []
    if isinstance(value, str):
        items = re.split(r"[,，;；/|｜]+", value)
    elif isinstance(value, (list, tuple)):
        items = [str(item) for item in value]
    else:
        items = [str(value)]
    seen, out = set(), []
    for item in items:
        tag = re.sub(r"\s+", " ", item).strip()[:40]
        if tag and tag not in seen:
            seen.add(tag)
            out.append(tag)
        if len(out) >= 20:
            break
    return out


def _normalize_options(raw, qtype):
    if qtype not in CHOICE_TYPES:
        return [], []
    raw_correct = []
    if isinstance(raw, dict):
        raw = [{"id": key, "text": value} for key, value in raw.items()]
    if not isinstance(raw, list) or len(raw) < 2:
        raise back_host.PluginHttpError(400, "选择题至少需要 2 个选项。")
    options, seen = [], set()
    for idx, item in enumerate(raw):
        if isinstance(item, str):
            oid, text = chr(65 + idx), item
            is_correct = False
        elif isinstance(item, dict):
            oid = str(item.get("id") or item.get("key") or chr(65 + idx)).strip()
            text = str(item.get("text") if item.get("text") is not None else item.get("label", "")).strip()
            is_correct = bool(item.get("is_correct") or item.get("correct"))
        else:
            raise back_host.PluginHttpError(400, "选项格式应为字符串或对象。")
        if not oid or oid in seen:
            raise back_host.PluginHttpError(400, f"选项 id 重复或为空: {oid!r}。")
        if not text:
            raise back_host.PluginHttpError(400, f"选项 {oid} 缺少文本。")
        seen.add(oid)
        options.append({"id": oid[:20], "text": text[:2000]})
        if is_correct:
            raw_correct.append(oid[:20])
    if len(options) > 12:
        raise back_host.PluginHttpError(400, "选项最多 12 个。")
    return options, raw_correct


def _parse_bool(value, field="answer"):
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)) and value in (0, 1):
        return bool(value)
    text = str(value if value is not None else "").strip().lower()
    if text in {"true", "t", "1", "yes", "y", "对", "正确", "是", "√"}:
        return True
    if text in {"false", "f", "0", "no", "n", "错", "错误", "否", "×"}:
        return False
    raise back_host.PluginHttpError(400, f"{field} 必须是判断题答案（true/false）。")


def _fill_texts(value):
    if isinstance(value, str):
        parts = [part.strip() for part in re.split(r"[|｜]+", value) if part.strip()]
        return parts or ([value.strip()] if value.strip() else [])
    if isinstance(value, (list, tuple)):
        out = []
        for item in value:
            text = str(item).strip()
            if text and text not in out:
                out.append(text[:500])
        return out
    if value is None:
        return []
    text = str(value).strip()
    return [text[:500]] if text else []


def _normalize_answer(qtype, raw, options, inferred_correct):
    option_ids = {opt["id"] for opt in options}
    if qtype in CHOICE_TYPES:
        values = raw
        if values is None and inferred_correct:
            values = inferred_correct
        if isinstance(values, dict):
            values = values.get("option_ids", values.get("options", values.get("values", values.get("value"))))
        if isinstance(values, str):
            values = [part.strip() for part in re.split(r"[,，\s]+", values) if part.strip()]
            if len(values) == 1 and len(values[0]) > 1 and all(ch in option_ids for ch in values[0]):
                values = list(values[0])
        if not isinstance(values, list) or not values:
            raise back_host.PluginHttpError(400, "选择题答案不能为空。")
        picked = []
        for item in values:
            oid = str(item).strip()
            if oid not in option_ids:
                raise back_host.PluginHttpError(400, f"答案选项不存在: {oid!r}。")
            if oid not in picked:
                picked.append(oid)
        if qtype == "single_choice" and len(picked) != 1:
            raise back_host.PluginHttpError(400, "单选题答案必须恰好 1 个选项。")
        return {"option_ids": sorted(picked, key=list(option_ids).index)}
    if qtype == "true_false":
        if isinstance(raw, dict):
            raw = raw.get("value", raw.get("answer"))
        return {"value": _parse_bool(raw)}
    if qtype in ("fill_blank", "cloze"):
        if isinstance(raw, dict):
            if raw.get("blanks") is not None:
                blanks = raw.get("blanks")
                if not isinstance(blanks, list) or not blanks:
                    raise back_host.PluginHttpError(400, "blanks 必须是非空数组。")
                normalized = []
                for blank in blanks:
                    variants = _fill_texts(blank)
                    if not variants:
                        raise back_host.PluginHttpError(400, "每个填空至少要有一个答案。")
                    normalized.append(variants)
                return {"blanks": normalized}
            value = raw.get("texts", raw.get("answers", raw.get("value", raw.get("text", raw.get("answer")))))
            texts = _fill_texts(value)
            if not texts:
                raise back_host.PluginHttpError(400, "填空题答案不能为空。")
            return {"texts": texts}
        texts = _fill_texts(raw)
        if not texts:
            raise back_host.PluginHttpError(400, "填空题答案不能为空。")
        return {"texts": texts}
    # short_answer / essay
    if isinstance(raw, dict):
        reference = str(raw.get("reference", raw.get("text", raw.get("answer", raw.get("value", "")))) or "").strip()
        accept = _fill_texts(raw.get("accept", raw.get("accepts", raw.get("answers"))))
        out = {"reference": reference[:5000]}
        if accept:
            out["accept"] = accept
        return out
    return {"reference": str(raw or "").strip()[:5000]}


def _normalize_rubric(raw):
    if raw is None:
        return {}
    if isinstance(raw, str):
        text = raw.strip()
        return {"text": text[:5000]} if text else {}
    if not isinstance(raw, dict):
        raise back_host.PluginHttpError(400, "rubric 必须是对象或字符串。")
    out = {}
    if raw.get("text") is not None:
        out["text"] = str(raw.get("text"))[:5000]
    if raw.get("keywords") is not None:
        keys = _clean_tags(raw.get("keywords"))
        if keys:
            out["keywords"] = keys[:30]
    if raw.get("points") is not None:
        out["points"] = str(raw.get("points"))[:2000]
    return out


def _normalize_question_payload(raw):
    if not isinstance(raw, dict):
        raise back_host.PluginHttpError(400, "题目必须是对象。")
    qtype = _question_type(raw.get("question_type", raw.get("type")))
    stem_raw = raw.get("stem", raw.get("question", raw.get("title")))
    stem_text = ""
    stem_images = []
    if isinstance(stem_raw, dict):
        stem_text = str(stem_raw.get("text", stem_raw.get("content", "")) or "").strip()
        images = stem_raw.get("images")
        if isinstance(images, list):
            stem_images = [str(x).strip()[:1000] for x in images if str(x).strip()][:10]
    else:
        stem_text = str(stem_raw or "").strip()
    if not stem_text:
        raise back_host.PluginHttpError(400, "题干 stem 不能为空。")
    if len(stem_text) > 20000:
        raise back_host.PluginHttpError(400, "题干过长（最多 20000 字符）。")
    stem = {"text": stem_text}
    if stem_images:
        stem["images"] = stem_images
    options, inferred_correct = _normalize_options(raw.get("options"), qtype)
    answer_raw = raw.get("answer", raw.get("correct_answer", raw.get("answer_key")))
    if answer_raw is None and raw.get("answers") is not None and qtype != "true_false":
        answer_raw = raw.get("answers")
    if answer_raw is None and qtype in CHOICE_TYPES and inferred_correct:
        answer_raw = inferred_correct
    answer = _normalize_answer(qtype, answer_raw, options, inferred_correct)
    difficulty = _int(raw.get("difficulty", 3), "difficulty", minimum=1, maximum=5)
    source_raw = raw.get("source")
    if isinstance(source_raw, dict):
        source = {str(k)[:40]: (str(v)[:500] if not isinstance(v, (int, float, bool)) else v)
                  for k, v in list(source_raw.items())[:20]}
    elif source_raw:
        source = {"label": str(source_raw)[:500]}
    else:
        source = {}
    status = str(raw.get("status", "active") or "active").strip().lower()
    if status not in ("active", "retired"):
        raise back_host.PluginHttpError(400, "status 只能是 active 或 retired。")
    payload = {
        "question_type": qtype,
        "stem": stem,
        "options": options,
        "answer": answer,
        "explanation": str(raw.get("explanation", raw.get("analysis", "")) or "").strip()[:20000],
        "rubric": _normalize_rubric(raw.get("rubric")),
        "tags": _clean_tags(raw.get("tags")),
        "difficulty": difficulty,
        "source": source,
    }
    external_id = str(raw.get("external_id", raw.get("id", "")) or "").strip()[:120]
    checksum = hashlib.sha256(_dumps(payload).encode("utf-8")).hexdigest()
    return {
        "question_type": payload["question_type"],
        "stem": payload["stem"],
        "options": payload["options"],
        "answer": payload["answer"],
        "explanation": payload["explanation"],
        "rubric": payload["rubric"],
        "tags": payload["tags"],
        "difficulty": payload["difficulty"],
        "source": payload["source"],
        "status": status,
        "external_id": external_id,
        "checksum": checksum,
        "payload": payload,
    }


def _payload_from_row(row):
    return {
        "question_type": row["question_type"],
        "stem": _loads(row["stem_json"], {"text": ""}),
        "options": _loads(row["options_json"], []),
        "answer": _loads(row["answer_json"], {}),
        "explanation": row["explanation"] or "",
        "rubric": _loads(row["rubric_json"], {}),
        "tags": _loads(row["tags_json"], []),
        "difficulty": int(row["difficulty"] or 3),
        "source": _loads(row["source_json"], {}),
    }


def _question_out(row, *, include_answer=True):
    payload = _payload_from_row(row)
    out = {
        "id": row["id"], "identity_id": row["identity_id"],
        "external_id": row["external_id"] or "",
        "question_type": payload["question_type"],
        "stem": payload["stem"], "options": payload["options"],
        "tags": payload["tags"], "difficulty": payload["difficulty"],
        "status": row["status"], "source": payload["source"],
        "version": int(row["version"] or 1),
        "checksum": row["checksum"],
        "has_explanation": bool(payload["explanation"]),
        "created_at": row["created_at"], "updated_at": row["updated_at"],
        "schema_version": int(row["schema_version"] or 1),
    }
    if include_answer:
        out.update({"answer": payload["answer"], "explanation": payload["explanation"],
                    "rubric": payload["rubric"]})
    return out


def _public_question(payload):
    answer = payload.get("answer") or {}
    blanks = answer.get("blanks")
    if isinstance(blanks, list) and blanks:
        blank_count = len(blanks)
    else:
        blank_count = 1
    return {
        "question_type": payload["question_type"],
        "stem": payload["stem"],
        "options": payload["options"],
        "tags": payload["tags"],
        "difficulty": payload["difficulty"],
        "blank_count": blank_count,
    }


def _solution_question(payload):
    return {
        "answer": payload["answer"],
        "explanation": payload["explanation"],
        "rubric": payload["rubric"],
    }


def _summarize_question(payload):
    stem = payload.get("stem") or {}
    text = str(stem.get("text") if isinstance(stem, dict) else stem or "").strip()
    return re.sub(r"\s+", " ", text)[:100]


def _grade(question_type, solution, user_answer, max_score=1.0):
    answer = solution.get("answer") if isinstance(solution, dict) and "answer" in solution else solution
    answer = answer if isinstance(answer, dict) else {}
    rubric = solution.get("rubric", {}) if isinstance(solution, dict) else {}
    max_score = float(max_score or 1.0)
    result = {"correct": False, "score": 0.0, "max_score": max_score, "pending": False, "detail": ""}
    if question_type in CHOICE_TYPES:
        picked = []
        raw = user_answer
        if isinstance(raw, dict):
            raw = raw.get("option_ids", raw.get("options", raw.get("value")))
        if isinstance(raw, str):
            raw = [part.strip() for part in re.split(r"[,，\s]+", raw) if part.strip()]
        if isinstance(raw, list):
            picked = sorted({str(item) for item in raw if str(item).strip()})
        expected = sorted(str(item) for item in (answer.get("option_ids") or []))
        correct = bool(expected) and picked == expected
        result.update({"correct": correct, "score": max_score if correct else 0.0,
                       "detail": "回答正确" if correct else "选项与正确答案不一致"})
        return result
    if question_type == "true_false":
        raw = user_answer.get("value", user_answer.get("answer")) if isinstance(user_answer, dict) else user_answer
        try:
            picked = _parse_bool(raw)
        except back_host.PluginHttpError:
            picked = None
        expected = bool(answer.get("value"))
        correct = picked is expected
        result.update({"correct": correct, "score": max_score if correct else 0.0,
                       "detail": "回答正确" if correct else "判断结果不正确"})
        return result
    if question_type in ("fill_blank", "cloze"):
        def norm(text):
            return re.sub(r"\s+", " ", str(text or "").strip()).casefold()
        if answer.get("blanks"):
            expected_blanks = answer.get("blanks") or []
            provided = None
            if isinstance(user_answer, dict):
                provided = user_answer.get("blanks")
                if provided is None:
                    texts = user_answer.get("texts")
                    if isinstance(texts, list) and len(texts) == len(expected_blanks):
                        provided = texts
                    elif isinstance(user_answer.get("text"), str):
                        provided = [user_answer.get("text")]
            elif isinstance(user_answer, list):
                provided = user_answer
            elif isinstance(user_answer, str):
                provided = [user_answer]
            if not isinstance(provided, list):
                provided = []
            hits = 0
            for idx, accepted in enumerate(expected_blanks):
                value = provided[idx] if idx < len(provided) else ""
                if isinstance(value, list):
                    ok = any(norm(v) in {norm(a) for a in accepted} for v in value)
                else:
                    ok = norm(value) in {norm(a) for a in accepted}
                if ok:
                    hits += 1
            correct = len(expected_blanks) > 0 and hits == len(expected_blanks)
            result.update({"correct": correct, "score": max_score * (hits / len(expected_blanks) if expected_blanks else 0),
                           "detail": f"答对 {hits}/{len(expected_blanks)} 空"})
            return result
        accepted = [norm(item) for item in (answer.get("texts") or [])]
        raw = user_answer
        if isinstance(raw, dict):
            raw = raw.get("text", raw.get("texts", raw.get("value", raw.get("answer"))))
        if isinstance(raw, list):
            value = raw[0] if raw else ""
        else:
            value = raw
        correct = norm(value) in accepted and bool(accepted)
        result.update({"correct": correct, "score": max_score if correct else 0.0,
                       "detail": "回答正确" if correct else "填空内容不一致"})
        return result
    # short_answer / essay
    text = user_answer
    if isinstance(user_answer, dict):
        text = user_answer.get("text", user_answer.get("answer", user_answer.get("value", "")))
    text = str(text or "").strip()
    accept = [str(item).strip() for item in (answer.get("accept") or []) if str(item).strip()]
    reference = str(answer.get("reference") or "").strip()
    keywords = [str(item).strip() for item in (rubric.get("keywords") or []) if str(item).strip()]
    if not keywords:
        keywords = [str(item).strip() for item in (answer.get("keywords") or []) if str(item).strip()]
    if not text:
        result.update({"correct": False, "score": 0.0, "detail": "未作答"})
        return result
    if accept and text.casefold() in {item.casefold() for item in accept}:
        result.update({"correct": True, "score": max_score, "detail": "回答正确"})
        return result
    if keywords:
        hits = [kw for kw in keywords if kw.casefold() in text.casefold()]
        ratio = len(hits) / len(keywords)
        score = round(max_score * ratio, 4)
        if ratio >= 0.6:
            result.update({"correct": True, "score": score,
                           "detail": f"命中关键词 {len(hits)}/{len(keywords)}"})
        else:
            result.update({"correct": None, "score": score, "pending": True,
                           "detail": f"命中关键词 {len(hits)}/{len(keywords)}，待自行对照参考答案"})
        return result
    if reference and text.casefold() == reference.casefold():
        result.update({"correct": True, "score": max_score, "detail": "回答正确"})
        return result
    result.update({"correct": None, "score": 0.0, "pending": True,
                   "detail": "主观题需自行对照参考答案"})
    return result


def _check_question_payload(payload, user_answer, max_score=1.0):
    solution = {"answer": payload["answer"], "explanation": payload["explanation"], "rubric": payload["rubric"]}
    return _grade(payload["question_type"], solution, user_answer, max_score)


def _insert_version(conn, question_id, version, payload, checksum, now):
    conn.execute(
        "INSERT INTO study_question_versions(question_id,version,payload_json,checksum,created_at) VALUES(?,?,?,?,?)",
        (question_id, version, _dumps(payload), checksum, now),
    )


# ------------------------------------------------------------- discovery APIs
def openapi(ctx, request):
    routes = [
        ("GET", "/api/plugins/study/v1/openapi.json", "本插件 API 描述"),
        ("GET", "/api/plugins/study/v1/guide", "AI/导入格式说明与提示词"),
        ("GET", "/api/plugins/study/v1/context", "学习上下文：题型/标签统计、错题数、卡组待复习数"),
        ("GET", "/api/plugins/study/v1/questions", "分页查询题库（tag/type/status/search）"),
        ("POST", "/api/plugins/study/v1/questions", "新增一道题"),
        ("POST", "/api/plugins/study/v1/questions/batch", "批量幂等写入题目（external_id/checksum，dry_run 可用）"),
        ("POST", "/api/plugins/study/v1/questions/import", "导入 JSON 或 Markdown 题目"),
        ("GET", "/api/plugins/study/v1/questions/{question_id}", "题目详情（含版本号）"),
        ("PUT", "/api/plugins/study/v1/questions/{question_id}", "更新题目并生成新版本"),
        ("DELETE", "/api/plugins/study/v1/questions/{question_id}", "删除无答题记录的题目，否则标记 retired"),
        ("POST", "/api/plugins/study/v1/questions/{question_id}/check", "判定单题答案"),
        ("GET", "/api/plugins/study/v1/wrong-book", "错题本"),
        ("DELETE", "/api/plugins/study/v1/wrong-book/{question_id}", "从错题本移除"),
        ("POST", "/api/plugins/study/v1/practice/start", "开始练习（返回答题快照）"),
        ("GET", "/api/plugins/study/v1/decks", "卡组列表与到期数量"),
        ("POST", "/api/plugins/study/v1/decks", "新增卡组"),
        ("POST", "/api/plugins/study/v1/decks/batch", "批量幂等写入卡组与卡片"),
        ("DELETE", "/api/plugins/study/v1/decks/{deck_id}", "删除卡组"),
        ("GET", "/api/plugins/study/v1/cards", "卡片列表"),
        ("POST", "/api/plugins/study/v1/cards", "新增卡片"),
        ("POST", "/api/plugins/study/v1/cards/batch", "批量写入卡片"),
        ("POST", "/api/plugins/study/v1/cards/from-questions", "把题库题目转为卡片"),
        ("DELETE", "/api/plugins/study/v1/cards/{card_id}", "删除卡片"),
        ("GET", "/api/plugins/study/v1/review/queue", "待复习队列"),
        ("POST", "/api/plugins/study/v1/reviews", "提交复习评分（FSRS 调度）"),
        ("GET", "/api/plugins/study/v1/exam-templates", "考试模板列表"),
        ("POST", "/api/plugins/study/v1/exam-templates", "新建考试模板"),
        ("PUT", "/api/plugins/study/v1/exam-templates/{template_id}", "更新考试模板"),
        ("DELETE", "/api/plugins/study/v1/exam-templates/{template_id}", "删除考试模板"),
        ("POST", "/api/plugins/study/v1/exams/start", "开始考试（模板或临时配置，返回题目快照）"),
        ("GET", "/api/plugins/study/v1/attempts", "练习/考试记录列表"),
        ("GET", "/api/plugins/study/v1/attempts/{attempt_id}", "答题详情与成绩"),
        ("POST", "/api/plugins/study/v1/attempts/{attempt_id}/answer", "保存/判定单题答案"),
        ("POST", "/api/plugins/study/v1/attempts/{attempt_id}/submit", "交卷并计算成绩"),
    ]
    paths = {}
    for method, path, summary in routes:
        rel = path.replace("/api/plugins/study", "")
        paths.setdefault(rel, {})[method.lower()] = {"summary": summary}
    return {
        "openapi": "3.1.0",
        "info": {"title": "Workbench Study API", "version": "1.0.0",
                 "description": "学习模块统一 API：题库、练习、考试、错题本、FSRS 复习。所有接口都需登录，并按 identity_id 隔离数据。"},
        "servers": [{"url": "/"}],
        "paths": paths,
    }


def guide(ctx, request):
    return {
        "name": "study",
        "version": "1.0.0",
        "question_types": list(QUESTION_TYPES),
        "card_types": list(CARD_TYPES),
        "limits": {"stem_chars": 20000, "options_max": 12, "tags_max": 20, "batch_max": 500,
                   "attempt_questions_max": 200, "review_limit_max": 200},
        "question_schema": {
            "external_id": "稳定外部 ID（可选，用于幂等 upsert）",
            "question_type": "single_choice | multiple_choice | true_false | fill_blank | short_answer | essay | cloze",
            "stem": {"text": "题干", "images": ["可选图片 URL"]},
            "options": [{"id": "A", "text": "选项文本", "is_correct": False}],
            "answer": {
                "single_choice/multiple_choice": {"option_ids": ["A"]},
                "true_false": {"value": True},
                "fill_blank/cloze": {"texts": ["答案1", "可接受答案2"]},
                "short_answer/essay": {"reference": "参考答案", "accept": ["可精确匹配的答案"]},
            },
            "explanation": "解析",
            "rubric": {"text": "评分说明", "keywords": ["关键词1", "关键词2"]},
            "tags": ["标签"],
            "difficulty": "1-5",
            "source": {"label": "来源"},
        },
        "batch_contract": {
            "endpoint": "POST /api/plugins/study/v1/questions/batch",
            "body": {"identity_id": 1, "dry_run": False, "upsert": True,
                     "items": ["<question object>"]},
            "idempotency": "external_id 优先；没有 external_id 时按内容 checksum 去重。same checksum 跳过，external_id 相同且内容变化则生成新版本。",
        },
        "markdown_import": {
            "endpoint": "POST /api/plugins/study/v1/questions/import",
            "format": "blocks separated by '---'; first line '## 题型'; options as 'A. ...'; meta lines '答案:', '解析:', '标签:', '难度:'",
            "example": "## 单选\n1+1=?\nA. 1\nB. 2\n答案: B\n解析: 基础算术\n标签: 数学, 基础\n---\n## 判断\n地球是圆的。\n答案: 对",
        },
        "ai_prompt": "你是学习题目整理助手。请把输入材料整理成 JSON 数组，每个元素符合 question_schema；选择题必须提供 options 和 answer.option_ids；判断题 answer.value 用布尔值；填空题给 answer.texts；主观题给 answer.reference 和 rubric.keywords。只输出 JSON，不要解释。",
    }


def context(ctx, request):
    db = _db(ctx)
    identity_id = _identity(ctx, db, request.query)
    questions = db.query("SELECT * FROM study_questions WHERE identity_id=? AND status='active'", (identity_id,))
    by_type, by_tag = {}, {}
    for row in questions:
        by_type[row["question_type"]] = by_type.get(row["question_type"], 0) + 1
        for tag in _loads(row["tags_json"], []):
            by_tag[tag] = by_tag.get(tag, 0) + 1
    wrong_count = db.query(
        "SELECT COUNT(*) AS n FROM study_wrong_book WHERE identity_id=? AND resolved_at IS NULL", (identity_id,)
    )[0]["n"]
    now = _iso(_now())
    due = db.query(
        "SELECT COUNT(*) AS n FROM study_cards WHERE identity_id=? AND status='active' AND due_at<=?",
        (identity_id, now),
    )[0]["n"]
    decks = db.query("SELECT COUNT(*) AS n FROM study_decks WHERE identity_id=?", (identity_id,))[0]["n"]
    templates = db.query("SELECT COUNT(*) AS n FROM study_exam_templates WHERE identity_id=?", (identity_id,))[0]["n"]
    return {
        "identity_id": identity_id,
        "question_count": len(questions),
        "by_type": by_type,
        "by_tag": by_tag,
        "wrong_count": wrong_count,
        "cards_due": due,
        "decks_count": decks,
        "exam_templates_count": templates,
    }


# ------------------------------------------------------------------ questions
def list_questions(ctx, request):
    db = _db(ctx)
    identity_id = _identity(ctx, db, request.query)
    q = request.query
    status = (q.get("status") or "active").strip()
    qtype = q.get("type") or q.get("question_type") or ""
    if qtype:
        qtype = _question_type(qtype)
    tag = (q.get("tag") or "").strip()
    search = (q.get("search") or q.get("q") or "").strip().lower()
    limit = _int(q.get("limit", 50), "limit", minimum=1, maximum=500)
    offset = _int(q.get("offset", 0), "offset", minimum=0)
    sql = "SELECT * FROM study_questions WHERE identity_id=?"
    params = [identity_id]
    if status != "all":
        sql += " AND status=?"
        params.append(status)
    if qtype:
        sql += " AND question_type=?"
        params.append(qtype)
    sql += " ORDER BY updated_at DESC, id DESC"
    rows = db.query(sql, tuple(params))
    filtered = []
    for row in rows:
        payload = _payload_from_row(row)
        if tag and tag not in payload["tags"]:
            continue
        if search:
            hay = " ".join([_summarize_question(payload), " ".join(payload["tags"]), payload["explanation"]]).lower()
            if search not in hay:
                continue
        filtered.append(row)
    total = len(filtered)
    page = filtered[offset:offset + limit]
    return {"identity_id": identity_id, "total": total, "limit": limit, "offset": offset,
            "items": [_question_out(row) for row in page]}


def get_question(ctx, request):
    db = _db(ctx)
    question_id = _int(request.params.get("question_id"), "question_id", required=True)
    rows = db.query("SELECT * FROM study_questions WHERE id=?", (question_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "题目不存在。")
    row = rows[0]
    _identity(ctx, db, request.query) if request.query.get("identity_id") else None
    out = _question_out(row)
    versions = db.query(
        "SELECT version,checksum,created_at FROM study_question_versions WHERE question_id=? ORDER BY version DESC",
        (question_id,),
    )
    out["versions"] = versions
    return out


def _create_question_conn(conn, identity_id, norm, now):
    cur = conn.execute(
        "INSERT INTO study_questions(identity_id,external_id,question_type,stem_json,options_json,answer_json,"
        "explanation,rubric_json,tags_json,difficulty,status,source_json,schema_version,checksum,version,created_at,updated_at) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (identity_id, norm["external_id"], norm["question_type"], _dumps(norm["stem"]), _dumps(norm["options"]),
         _dumps(norm["answer"]), norm["explanation"], _dumps(norm["rubric"]), _dumps(norm["tags"]),
         norm["difficulty"], norm["status"], _dumps(norm["source"]), SCHEMA_VERSION, norm["checksum"], 1, now, now),
    )
    question_id = cur.lastrowid
    _insert_version(conn, question_id, 1, norm["payload"], norm["checksum"], now)
    return question_id


def _update_question_conn(conn, row, norm, now):
    new_version = int(row["version"] or 1) + 1
    conn.execute(
        "UPDATE study_questions SET external_id=?,question_type=?,stem_json=?,options_json=?,answer_json=?,"
        "explanation=?,rubric_json=?,tags_json=?,difficulty=?,status=?,source_json=?,schema_version=?,checksum=?,"
        "version=?,updated_at=? WHERE id=?",
        (norm["external_id"], norm["question_type"], _dumps(norm["stem"]), _dumps(norm["options"]),
         _dumps(norm["answer"]), norm["explanation"], _dumps(norm["rubric"]), _dumps(norm["tags"]),
         norm["difficulty"], norm["status"], _dumps(norm["source"]), SCHEMA_VERSION, norm["checksum"],
         new_version, now, row["id"]),
    )
    _insert_version(conn, row["id"], new_version, norm["payload"], norm["checksum"], now)
    return new_version


def create_question(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    norm = _normalize_question_payload(body)
    now = _iso(_now())
    with db.connect() as conn:
        existing = None
        if norm["external_id"]:
            found = conn.execute("SELECT * FROM study_questions WHERE identity_id=? AND external_id=?",
                                 (identity_id, norm["external_id"])).fetchone()
            existing = found
        if existing is None:
            dup = conn.execute("SELECT * FROM study_questions WHERE identity_id=? AND checksum=? LIMIT 1",
                               (identity_id, norm["checksum"])).fetchone()
            if dup is not None and not body.get("allow_duplicate"):
                return {"ok": True, "status": "duplicate", "id": dup["id"], "version": dup["version"]}
        if existing is not None:
            version = _update_question_conn(conn, existing, norm, now)
            row = conn.execute("SELECT * FROM study_questions WHERE id=?", (existing["id"],)).fetchone()
            return {"ok": True, "status": "updated", "id": row["id"], "version": version,
                    "question": _question_out(row)}
        question_id = _create_question_conn(conn, identity_id, norm, now)
        row = conn.execute("SELECT * FROM study_questions WHERE id=?", (question_id,)).fetchone()
    return {"ok": True, "status": "created", "id": row["id"], "version": 1, "question": _question_out(row)}


def _batch_process(conn, identity_id, raw_items, *, upsert=False, dry_run=False, allow_duplicate=False):
    results = []
    summary = {"total": len(raw_items), "created": 0, "updated": 0, "skipped": 0, "errors": 0, "would_create": 0, "would_update": 0}
    if not isinstance(raw_items, list):
        raise back_host.PluginHttpError(400, "items 必须是数组。")
    if len(raw_items) > 500:
        raise back_host.PluginHttpError(400, "单次批量最多 500 题。")
    now = _iso(_now())
    seen_checksums, seen_external = {}, {}
    for index, raw in enumerate(raw_items):
        try:
            norm = _normalize_question_payload(raw)
            key = (norm["external_id"] or "") + "|" + norm["checksum"]
            if key in seen_checksums:
                summary["skipped"] += 1
                results.append({"index": index, "status": "duplicate", "id": seen_checksums[key],
                                "external_id": norm["external_id"], "message": "批内重复"})
                continue
            existing = None
            if norm["external_id"]:
                existing = conn.execute("SELECT * FROM study_questions WHERE identity_id=? AND external_id=?",
                                        (identity_id, norm["external_id"])).fetchone()
            if existing is not None:
                if existing["checksum"] == norm["checksum"]:
                    summary["skipped"] += 1
                    results.append({"index": index, "status": "unchanged", "id": existing["id"],
                                    "external_id": norm["external_id"]})
                    seen_checksums[key] = existing["id"]
                    continue
                if not upsert:
                    summary["skipped"] += 1
                    results.append({"index": index, "status": "exists", "id": existing["id"],
                                    "external_id": norm["external_id"], "message": "external_id 已存在，未开启 upsert"})
                    seen_checksums[key] = existing["id"]
                    continue
                if dry_run:
                    summary["would_update"] += 1
                    results.append({"index": index, "status": "would_update", "id": existing["id"],
                                    "external_id": norm["external_id"]})
                    seen_checksums[key] = existing["id"]
                    continue
                version = _update_question_conn(conn, existing, norm, now)
                summary["updated"] += 1
                results.append({"index": index, "status": "updated", "id": existing["id"],
                                "version": version, "external_id": norm["external_id"]})
                seen_checksums[key] = existing["id"]
                continue
            dup = conn.execute("SELECT * FROM study_questions WHERE identity_id=? AND checksum=? LIMIT 1",
                               (identity_id, norm["checksum"])).fetchone()
            if dup is not None and not allow_duplicate:
                summary["skipped"] += 1
                results.append({"index": index, "status": "duplicate", "id": dup["id"],
                                "external_id": norm["external_id"], "message": "内容与已有题目相同"})
                seen_checksums[key] = dup["id"]
                continue
            if norm["external_id"] and norm["external_id"] in seen_external:
                summary["skipped"] += 1
                results.append({"index": index, "status": "duplicate_external_id",
                                "id": seen_external[norm["external_id"]], "external_id": norm["external_id"]})
                continue
            if dry_run:
                summary["would_create"] += 1
                results.append({"index": index, "status": "would_create", "external_id": norm["external_id"]})
                seen_external[norm["external_id"]] = None
                seen_checksums[key] = None
                continue
            question_id = _create_question_conn(conn, identity_id, norm, now)
            summary["created"] += 1
            results.append({"index": index, "status": "created", "id": question_id,
                            "version": 1, "external_id": norm["external_id"]})
            seen_checksums[key] = question_id
            if norm["external_id"]:
                seen_external[norm["external_id"]] = question_id
        except back_host.PluginHttpError as exc:
            summary["errors"] += 1
            results.append({"index": index, "status": "error", "error": exc.message})
        except Exception as exc:  # keep batch going on malformed item
            summary["errors"] += 1
            results.append({"index": index, "status": "error", "error": str(exc)[:300]})
    return summary, results


def batch_questions(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    items = body.get("items", body.get("questions"))
    if not isinstance(items, list):
        raise back_host.PluginHttpError(400, "items 必须是数组。")
    dry_run = bool(body.get("dry_run", False))
    upsert = bool(body.get("upsert", False))
    allow_duplicate = bool(body.get("allow_duplicate", False))
    if dry_run:
        with db.connect() as conn:
            summary, results = _batch_process(conn, identity_id, items, upsert=upsert, dry_run=True,
                                              allow_duplicate=allow_duplicate)
        return {"ok": summary["errors"] == 0, "dry_run": True, "identity_id": identity_id,
                "summary": summary, "results": results}
    with db.connect() as conn:
        summary, results = _batch_process(conn, identity_id, items, upsert=upsert, dry_run=False,
                                          allow_duplicate=allow_duplicate)
    return {"ok": summary["errors"] == 0, "identity_id": identity_id, "summary": summary, "results": results}


def _parse_markdown(text):
    blocks = []
    current_type = "single_choice"
    lines = str(text or "").replace("\r\n", "\n").split("\n")
    stem_lines, options, meta = [], [], {}
    in_block = False

    def flush():
        nonlocal stem_lines, options, meta, in_block
        if not in_block and not stem_lines and not options:
            return
        if stem_lines or options:
            item = {
                "question_type": current_type,
                "stem": " ".join(line.strip() for line in stem_lines if line.strip()),
                "options": options,
            }
            if meta.get("answer") is not None:
                item["answer"] = meta["answer"]
            if meta.get("explanation"):
                item["explanation"] = meta["explanation"]
            if meta.get("tags"):
                item["tags"] = meta["tags"]
            if meta.get("difficulty"):
                item["difficulty"] = meta["difficulty"]
            if meta.get("external_id"):
                item["external_id"] = meta["external_id"]
            blocks.append(item)
        stem_lines, options, meta, in_block = [], [], {}, False

    meta_re = re.compile(r"^(答案|解析|标签|难度|外部编号|external_id|类型|答案选项)\s*[:：]\s*(.*)$")
    opt_re = re.compile(r"^([A-Za-z][A-Za-z0-9]?)\s*[.、)．:：]\s*(.+)$")
    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            continue
        if re.fullmatch(r"-{3,}", line):
            flush()
            continue
        if line.startswith("## "):
            flush()
            token = line[3:].strip()
            # allow "## 单选" or "## 1. 单选" or "## 题 1（单选）"
            upper = token.lower()
            found = None
            for key, value in TYPE_ALIASES.items():
                if key in upper or key in token:
                    found = value
                    break
            current_type = found or current_type
            in_block = True
            continue
        if line.startswith("### "):
            if in_block and (stem_lines or options):
                flush()
            current_type = current_type
            in_block = True
            stem_lines.append(line[4:].strip())
            continue
        m = meta_re.match(line)
        if m:
            key, value = m.group(1), m.group(2).strip()
            in_block = True
            if key == "类型":
                current_type = _question_type(value)
            elif key == "标签":
                meta["tags"] = _clean_tags(value)
            elif key == "难度":
                try:
                    meta["difficulty"] = int(value)
                except ValueError:
                    pass
            elif key in ("外部编号", "external_id"):
                meta["external_id"] = value
            elif key == "答案":
                meta["answer"] = value
            elif key == "答案选项":
                meta["answer"] = value
            elif key == "解析":
                meta["explanation"] = value
            continue
        om = opt_re.match(line)
        if om and (in_block or options or current_type in CHOICE_TYPES):
            options.append({"id": om.group(1).upper(), "text": om.group(2).strip()})
            in_block = True
            continue
        stem_lines.append(line)
        in_block = True
    flush()
    return blocks


def import_questions(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    fmt = str(body.get("format", "json") or "json").strip().lower()
    dry_run = bool(body.get("dry_run", False))
    upsert = bool(body.get("upsert", False))
    if fmt in ("json", "items"):
        raw = body.get("items")
        if raw is None:
            content = body.get("content", "")
            try:
                raw = json.loads(content) if isinstance(content, str) else content
            except ValueError as exc:
                raise back_host.PluginHttpError(400, f"JSON 解析失败: {exc}")
        if isinstance(raw, dict):
            raw = raw.get("questions", raw.get("items"))
        if not isinstance(raw, list):
            raise back_host.PluginHttpError(400, "JSON 内容必须是题目数组或包含 questions/items 的对象。")
    elif fmt in ("markdown", "md", "text"):
        items = _parse_markdown(body.get("content", ""))
        if not items:
            raise back_host.PluginHttpError(400, "没有从 Markdown 中解析出题目，请检查格式。")
        # In Markdown, answer is plain text; adapt per type.
        raw = []
        for item in items:
            item = dict(item)
            qtype = item.get("question_type")
            ans = item.get("answer")
            if qtype in CHOICE_TYPES:
                item["answer"] = ans
            elif qtype == "true_false":
                item["answer"] = ans
            else:
                item["answer"] = ans
            raw.append(item)
    else:
        raise back_host.PluginHttpError(400, "format 只支持 json 或 markdown。")
    if dry_run:
        with db.connect() as conn:
            summary, results = _batch_process(conn, identity_id, raw, upsert=upsert, dry_run=True)
    else:
        with db.connect() as conn:
            summary, results = _batch_process(conn, identity_id, raw, upsert=upsert, dry_run=False)
        if summary["created"] or summary["updated"]:
            ctx.emit("study.question.imported", {"identity_id": identity_id, "created": summary["created"],
                                                  "updated": summary["updated"]})
    return {"ok": summary["errors"] == 0, "format": fmt, "dry_run": dry_run,
            "identity_id": identity_id, "summary": summary, "results": results}


def update_question(ctx, request):
    db = _db(ctx)
    question_id = _int(request.params.get("question_id"), "question_id", required=True)
    body = _body(request)
    rows = db.query("SELECT * FROM study_questions WHERE id=?", (question_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "题目不存在。")
    row = rows[0]
    identity_id = row["identity_id"]
    if body.get("identity_id") is not None:
        _identity(ctx, db, body)
    merged = _payload_from_row(row)
    merged.update({k: v for k, v in body.items() if k not in ("id", "identity_id", "version", "status", "external_id")})
    merged["status"] = body.get("status", row["status"])
    merged["external_id"] = body.get("external_id", row["external_id"] or "")
    norm = _normalize_question_payload(merged)
    now = _iso(_now())
    with db.connect() as conn:
        version = _update_question_conn(conn, row, norm, now)
        updated = conn.execute("SELECT * FROM study_questions WHERE id=?", (question_id,)).fetchone()
    return {"ok": True, "id": question_id, "version": version, "question": _question_out(updated)}


def delete_question(ctx, request):
    db = _db(ctx)
    question_id = _int(request.params.get("question_id"), "question_id", required=True)
    rows = db.query("SELECT * FROM study_questions WHERE id=?", (question_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "题目不存在。")
    refs = db.query("SELECT COUNT(*) AS n FROM study_attempt_items WHERE question_id=?", (question_id,))[0]["n"]
    if refs:
        db.execute("UPDATE study_questions SET status='retired',updated_at=? WHERE id=?", (_iso(_now()), question_id))
        return {"ok": True, "retired": True, "deleted": False, "id": question_id,
                "message": "已有答题记录，题目已停用（历史答题快照保留）。"}
    with db.connect() as conn:
        conn.execute("DELETE FROM study_questions WHERE id=?", (question_id,))
    return {"ok": True, "retired": False, "deleted": True, "id": question_id}


def check_question(ctx, request):
    db = _db(ctx)
    question_id = _int(request.params.get("question_id"), "question_id", required=True)
    body = _body(request)
    rows = db.query("SELECT * FROM study_questions WHERE id=?", (question_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "题目不存在。")
    payload = _payload_from_row(rows[0])
    result = _check_question_payload(payload, body.get("answer"), float(body.get("max_score", 1) or 1))
    return {"ok": True, "question_id": question_id, "result": result,
            "answer": payload["answer"], "explanation": payload["explanation"]}


# ------------------------------------------------------------------ wrong book
def list_wrong_book(ctx, request):
    db = _db(ctx)
    identity_id = _identity(ctx, db, request.query)
    rows = db.query(
        "SELECT w.question_id,w.wrong_count,w.last_wrong_at,w.updated_at,q.* FROM study_wrong_book w "
        "JOIN study_questions q ON q.id=w.question_id "
        "WHERE w.identity_id=? AND w.resolved_at IS NULL ORDER BY w.last_wrong_at DESC",
        (identity_id,),
    )
    items = []
    for row in rows:
        item = _question_out(row)
        item.update({"wrong_count": row["wrong_count"], "last_wrong_at": row["last_wrong_at"]})
        items.append(item)
    return {"identity_id": identity_id, "count": len(items), "items": items}


def delete_wrong_book(ctx, request):
    db = _db(ctx)
    question_id = _int(request.params.get("question_id"), "question_id", required=True)
    identity_id = _identity(ctx, db, request.query or _body(request))
    db.execute(
        "UPDATE study_wrong_book SET resolved_at=?,updated_at=? WHERE identity_id=? AND question_id=? AND resolved_at IS NULL",
        (_iso(_now()), _iso(_now()), identity_id, question_id),
    )
    return {"ok": True, "question_id": question_id, "resolved": True}


def _mark_wrong(conn, identity_id, question_id, now):
    existing = conn.execute("SELECT wrong_count FROM study_wrong_book WHERE identity_id=? AND question_id=?",
                            (identity_id, question_id)).fetchone()
    if existing:
        conn.execute(
            "UPDATE study_wrong_book SET wrong_count=wrong_count+1,last_wrong_at=?,resolved_at=NULL,updated_at=? "
            "WHERE identity_id=? AND question_id=?",
            (now, now, identity_id, question_id),
        )
    else:
        conn.execute(
            "INSERT INTO study_wrong_book(identity_id,question_id,wrong_count,last_wrong_at,resolved_at,updated_at) "
            "VALUES(?,?,1,?,NULL,?)",
            (identity_id, question_id, now, now),
        )


# ------------------------------------------------------------------ attempts
def _create_attempt_items(conn, attempt_id, question_rows, *, section_scores=None):
    items = []
    for idx, row in enumerate(question_rows):
        payload = _payload_from_row(row)
        max_score = float(section_scores[idx]) if section_scores else 1.0
        cur = conn.execute(
            "INSERT INTO study_attempt_items(attempt_id,question_id,question_version,position,max_score,payload_json,solution_json) "
            "VALUES(?,?,?,?,?,?,?)",
            (attempt_id, row["id"], int(row["version"] or 1), idx + 1, max_score,
             _dumps(_public_question(payload)), _dumps(_solution_question(payload))),
        )
        items.append({"id": cur.lastrowid, "question_id": row["id"], "position": idx + 1,
                      "max_score": max_score, "payload": _public_question(payload)})
    return items


def _attempt_summary(row):
    return {
        "id": row["id"], "identity_id": row["identity_id"], "kind": row["kind"],
        "title": row["title"], "mode": row["mode"], "status": row["status"],
        "started_at": row["started_at"], "ends_at": row["ends_at"], "submitted_at": row["submitted_at"],
        "score": row["score"], "max_score": row["max_score"], "config": _loads(row["config_json"], {}),
        "meta": _loads(row["meta_json"], {}),
    }


def _attempt_detail(db, attempt_id, *, include_solution=None, hide_result=None):
    rows = db.query("SELECT * FROM study_attempts WHERE id=?", (attempt_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "答题记录不存在。")
    attempt = rows[0]
    items = db.query("SELECT * FROM study_attempt_items WHERE attempt_id=? ORDER BY position", (attempt_id,))
    submitted = attempt["status"] == "submitted"
    show_solution = submitted if include_solution is None else include_solution
    if hide_result is None:
        hide_result = submitted is False and attempt["kind"] == "exam"
    out_items = []
    for item in items:
        payload = _loads(item["payload_json"], {})
        solution = _loads(item["solution_json"], {})
        entry = {
            "id": item["id"], "question_id": item["question_id"], "position": item["position"],
            "max_score": item["max_score"], "payload": payload,
            "answer": _loads(item["answer_json"], None) if item["answer_json"] else None,
            "correct": None if item["correct"] is None else bool(item["correct"]),
            "score": item["score"], "pending": bool(item["pending"]), "time_ms": item["time_ms"],
            "flagged": bool(item["flagged"]), "answered_at": item["answered_at"],
        }
        if hide_result:
            entry["correct"] = None
            entry["score"] = None
            entry["pending"] = False
        if show_solution:
            entry["solution"] = solution
        out_items.append(entry)
    out = _attempt_summary(attempt)
    out["items"] = out_items
    out["answered_count"] = sum(1 for item in items if item["answer_json"] not in (None, ""))
    out["question_count"] = len(items)
    if attempt["status"] == "active" and attempt["ends_at"]:
        ends = _parse_iso(attempt["ends_at"])
        out["remaining_seconds"] = max(0, int((ends - _now()).total_seconds())) if ends else None
    return out


def start_practice(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    scope = str(body.get("scope", "all") or "all").strip()
    mode = str(body.get("mode", "immediate") or "immediate").strip()
    if mode not in ("immediate", "sheet"):
        raise back_host.PluginHttpError(400, "mode 只能是 immediate 或 sheet。")
    count = _int(body.get("count", 20), "count", minimum=1, maximum=200)
    rows = db.query("SELECT * FROM study_questions WHERE identity_id=? AND status='active'", (identity_id,))
    if scope == "wrong":
        wrong = db.query("SELECT question_id FROM study_wrong_book WHERE identity_id=? AND resolved_at IS NULL",
                         (identity_id,))
        wrong_ids = {row["question_id"] for row in wrong}
        rows = [row for row in rows if row["id"] in wrong_ids]
    elif scope == "tag":
        tag = str(body.get("tag") or "").strip()
        if not tag:
            raise back_host.PluginHttpError(400, "按标签练习需要提供 tag。")
        rows = [row for row in rows if tag in _loads(row["tags_json"], [])]
    elif scope == "ids":
        ids = body.get("question_ids") or body.get("ids") or []
        if not isinstance(ids, list) or not ids:
            raise back_host.PluginHttpError(400, "scope=ids 需要提供 question_ids。")
        wanted = {int(x) for x in ids}
        rows = [row for row in rows if row["id"] in wanted]
    elif scope != "all":
        raise back_host.PluginHttpError(400, "scope 只支持 all / tag / wrong / ids。")
    if body.get("question_type"):
        qtype = _question_type(body.get("question_type"))
        rows = [row for row in rows if row["question_type"] == qtype]
    if not rows:
        raise back_host.PluginHttpError(400, "没有可练习的题目。")
    if body.get("shuffle", True):
        random.shuffle(rows)
    rows = rows[:count]
    now = _now()
    with db.connect() as conn:
        cur = conn.execute(
            "INSERT INTO study_attempts(identity_id,kind,ref_type,ref_id,title,mode,config_json,status,started_at,max_score) "
            "VALUES(?,?,?,?,?,?,?,?,?,?)",
            (identity_id, "practice", "", None, f"练习 · {len(rows)} 题", mode,
             _dumps({"scope": scope, "tag": body.get("tag", ""), "mode": mode, "count": count}),
             "active", _iso(now), float(len(rows))),
        )
        attempt_id = cur.lastrowid
        _create_attempt_items(conn, attempt_id, rows)
    return {"ok": True, "attempt": _attempt_detail(db, attempt_id)}


def list_attempts(ctx, request):
    db = _db(ctx)
    identity_id = _identity(ctx, db, request.query)
    kind = str(request.query.get("kind") or "").strip()
    limit = _int(request.query.get("limit", 30), "limit", minimum=1, maximum=200)
    sql = "SELECT * FROM study_attempts WHERE identity_id=?"
    params = [identity_id]
    if kind:
        sql += " AND kind=?"
        params.append(kind)
    sql += " ORDER BY started_at DESC, id DESC LIMIT ?"
    params.append(limit)
    rows = db.query(sql, tuple(params))
    items = []
    for row in rows:
        summary = _attempt_summary(row)
        counts = db.query(
            "SELECT COUNT(*) AS total, SUM(CASE WHEN answer_json IS NOT NULL THEN 1 ELSE 0 END) AS answered "
            "FROM study_attempt_items WHERE attempt_id=?",
            (row["id"],),
        )[0]
        summary["question_count"] = int(counts["total"] or 0)
        summary["answered_count"] = int(counts["answered"] or 0)
        items.append(summary)
    return {"identity_id": identity_id, "items": items}


def get_attempt(ctx, request):
    db = _db(ctx)
    attempt_id = _int(request.params.get("attempt_id"), "attempt_id", required=True)
    attempt = _attempt_detail(db, attempt_id)
    if request.query.get("identity_id"):
        _identity(ctx, db, request.query)
    return {"ok": True, "attempt": attempt}


def _record_answer(conn, attempt, item, answer, time_ms=0, flagged=None, mark_wrong=None):
    payload = _loads(item["payload_json"], {})
    solution = _loads(item["solution_json"], {})
    result = _grade(payload.get("question_type"), solution, answer, float(item["max_score"] or 1))
    now = _iso(_now())
    conn.execute(
        "UPDATE study_attempt_items SET answer_json=?,correct=?,score=?,pending=?,time_ms=?,flagged=COALESCE(?,flagged),answered_at=? "
        "WHERE id=?",
        (_dumps(answer), None if result["correct"] is None else (1 if result["correct"] else 0),
         result["score"], 1 if result["pending"] else 0, int(time_ms or 0),
         None if flagged is None else (1 if flagged else 0), now, item["id"]),
    )
    should_mark = (attempt["kind"] != "exam") if mark_wrong is None else mark_wrong
    if result["correct"] is False and should_mark:
        _mark_wrong(conn, attempt["identity_id"], item["question_id"], now)
    return result, {"answer": solution.get("answer"), "explanation": solution.get("explanation", "")}


def _auto_submit(conn, attempt):
    item_rows = conn.execute("SELECT * FROM study_attempt_items WHERE attempt_id=? ORDER BY position",
                             (attempt["id"],)).fetchall()
    total_score, total_max, correct_count, pending_count = 0.0, 0.0, 0, 0
    for item in item_rows:
        total_max += float(item["max_score"] or 0)
        if item["answer_json"] in (None, ""):
            conn.execute("UPDATE study_attempt_items SET correct=0,score=0,pending=0 WHERE id=?", (item["id"],))
            continue
        if item["correct"] is None and item["pending"]:
            pending_count += 1
        if item["correct"]:
            correct_count += 1
        elif attempt["kind"] == "exam" and item["correct"] is not None:
            _mark_wrong(conn, attempt["identity_id"], item["question_id"], _iso(_now()))
        total_score += float(item["score"] or 0)
    now = _iso(_now())
    conn.execute(
        "UPDATE study_attempts SET status='submitted',submitted_at=?,score=?,max_score=? WHERE id=?",
        (now, round(total_score, 4), round(total_max, 4), attempt["id"]),
    )
    return {"score": round(total_score, 4), "max_score": round(total_max, 4),
            "correct_count": correct_count, "pending_count": pending_count,
            "question_count": len(item_rows)}


def answer_attempt(ctx, request):
    db = _db(ctx)
    attempt_id = _int(request.params.get("attempt_id"), "attempt_id", required=True)
    body = _body(request)
    rows = db.query("SELECT * FROM study_attempts WHERE id=?", (attempt_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "答题记录不存在。")
    attempt = rows[0]
    if attempt["status"] != "active":
        raise back_host.PluginHttpError(409, "本次答题已结束，请查看结果。")
    if attempt["ends_at"]:
        ends = _parse_iso(attempt["ends_at"])
        if ends and _now() >= ends:
            with db.connect() as conn:
                _auto_submit(conn, attempt)
            return {"ok": False, "expired": True, "message": "考试已到时，已自动交卷。",
                    "attempt": _attempt_detail(db, attempt_id)}
    item_id = body.get("item_id")
    position = body.get("position")
    if item_id is not None:
        item_rows = db.query("SELECT * FROM study_attempt_items WHERE attempt_id=? AND id=?", (attempt_id, int(item_id)))
    elif position is not None:
        item_rows = db.query("SELECT * FROM study_attempt_items WHERE attempt_id=? AND position=?", (attempt_id, int(position)))
    else:
        raise back_host.PluginHttpError(400, "需要提供 item_id 或 position。")
    if not item_rows:
        raise back_host.PluginHttpError(404, "答题项不存在。")
    with db.connect() as conn:
        attempt = conn.execute("SELECT * FROM study_attempts WHERE id=?", (attempt_id,)).fetchone()
        item = conn.execute("SELECT * FROM study_attempt_items WHERE id=?", (item_rows[0]["id"],)).fetchone()
        result, solution = _record_answer(conn, attempt, item, body.get("answer"), body.get("time_ms", 0),
                                          body.get("flagged"))
        counts = conn.execute(
            "SELECT COUNT(*) AS total, SUM(CASE WHEN answer_json IS NOT NULL THEN 1 ELSE 0 END) AS answered "
            "FROM study_attempt_items WHERE attempt_id=?", (attempt_id,)).fetchone()
    progress = {"answered": int(counts["answered"] or 0), "total": int(counts["total"] or 0)}
    if attempt["kind"] == "exam":
        # 考试进行中不回传判分与答案，避免泄题；成绩在交卷后统一给出。
        return {"ok": True, "item_id": item["id"], "position": item["position"],
                "recorded": True, "progress": progress}
    return {"ok": True, "item_id": item["id"], "position": item["position"], "result": result,
            "answer": solution["answer"], "explanation": solution["explanation"],
            "progress": progress}


def submit_attempt(ctx, request):
    db = _db(ctx)
    attempt_id = _int(request.params.get("attempt_id"), "attempt_id", required=True)
    body = _body(request)
    rows = db.query("SELECT * FROM study_attempts WHERE id=?", (attempt_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "答题记录不存在。")
    attempt = rows[0]
    if attempt["status"] == "submitted":
        return {"ok": True, "already_submitted": True, "attempt": _attempt_detail(db, attempt_id)}
    answers = body.get("answers")
    with db.connect() as conn:
        attempt = conn.execute("SELECT * FROM study_attempts WHERE id=?", (attempt_id,)).fetchone()
        if isinstance(answers, list):
            for entry in answers:
                if not isinstance(entry, dict):
                    continue
                item = None
                if entry.get("item_id") is not None:
                    item = conn.execute("SELECT * FROM study_attempt_items WHERE attempt_id=? AND id=?",
                                        (attempt_id, int(entry["item_id"]))).fetchone()
                elif entry.get("position") is not None:
                    item = conn.execute("SELECT * FROM study_attempt_items WHERE attempt_id=? AND position=?",
                                        (attempt_id, int(entry["position"]))).fetchone()
                if item is None:
                    continue
                _record_answer(conn, attempt, item, entry.get("answer"), entry.get("time_ms", 0),
                               entry.get("flagged"))
        summary = _auto_submit(conn, attempt)
    ctx.emit("study.attempt.submitted", {"identity_id": attempt["identity_id"], "attempt_id": attempt_id,
                                          "kind": attempt["kind"], "score": summary["score"]})
    return {"ok": True, "summary": summary, "attempt": _attempt_detail(db, attempt_id)}


def _recompute_attempt_score(conn, attempt_id):
    item_rows = conn.execute("SELECT * FROM study_attempt_items WHERE attempt_id=? ORDER BY position",
                             (attempt_id,)).fetchall()
    total_score, total_max = 0.0, 0.0
    for item in item_rows:
        total_max += float(item["max_score"] or 0)
        total_score += float(item["score"] or 0)
    conn.execute("UPDATE study_attempts SET score=?,max_score=? WHERE id=?",
                 (round(total_score, 4), round(total_max, 4), attempt_id))


def self_grade_attempt(ctx, request):
    db = _db(ctx)
    attempt_id = _int(request.params.get("attempt_id"), "attempt_id", required=True)
    body = _body(request)
    rows = db.query("SELECT * FROM study_attempts WHERE id=?", (attempt_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "答题记录不存在。")
    attempt = rows[0]
    if attempt["status"] not in ("active", "submitted"):
        raise back_host.PluginHttpError(409, "该记录不可再自评。")
    score = _int(body.get("score"), "score", required=True, minimum=0, maximum=1000)
    item_id = body.get("item_id")
    position = body.get("position")
    if item_id is not None:
        item_rows = db.query("SELECT * FROM study_attempt_items WHERE attempt_id=? AND id=?", (attempt_id, int(item_id)))
    elif position is not None:
        item_rows = db.query("SELECT * FROM study_attempt_items WHERE attempt_id=? AND position=?", (attempt_id, int(position)))
    else:
        raise back_host.PluginHttpError(400, "需要提供 item_id 或 position。")
    if not item_rows:
        raise back_host.PluginHttpError(404, "答题项不存在。")
    item = item_rows[0]
    max_score = float(item["max_score"] or 1)
    if score > max_score:
        raise back_host.PluginHttpError(400, "自评分数不能超过本题满分 %g。" % max_score)
    now = _iso(_now())
    with db.connect() as conn:
        conn.execute(
            "UPDATE study_attempt_items SET score=?,correct=?,pending=0,answered_at=? WHERE id=?",
            (float(score), 1 if score >= max_score else 0, now, item["id"]),
        )
        _recompute_attempt_score(conn, attempt_id)
    ctx.emit("study.attempt.self_graded", {"identity_id": attempt["identity_id"], "attempt_id": attempt_id,
                                           "item_id": item["id"]})
    return {"ok": True, "attempt": _attempt_detail(db, attempt_id)}


# ------------------------------------------------------------------ decks / cards
def _deck_out(row, *, total=None, due=None):
    return {"id": row["id"], "identity_id": row["identity_id"], "external_id": row["external_id"] or "",
            "name": row["name"], "description": row["description"] or "",
            "created_at": row["created_at"], "updated_at": row["updated_at"],
            "card_count": int(total or 0), "due_count": int(due or 0)}


def list_decks(ctx, request):
    db = _db(ctx)
    identity_id = _identity(ctx, db, request.query)
    rows = db.query("SELECT * FROM study_decks WHERE identity_id=? ORDER BY updated_at DESC, id DESC", (identity_id,))
    now = _iso(_now())
    out = []
    for row in rows:
        counts = db.query(
            "SELECT COUNT(*) AS total, SUM(CASE WHEN status='active' AND due_at<=? THEN 1 ELSE 0 END) AS due "
            "FROM study_cards WHERE deck_id=?", (now, row["id"]),
        )[0]
        out.append(_deck_out(row, total=counts["total"], due=counts["due"]))
    return {"identity_id": identity_id, "items": out}


def _create_deck(db, identity_id, body):
    name = str(body.get("name") or "").strip()[:120]
    if not name:
        raise back_host.PluginHttpError(400, "卡组名称不能为空。")
    external_id = str(body.get("external_id") or "").strip()[:120]
    description = str(body.get("description") or "").strip()[:1000]
    now = _iso(_now())
    with db.connect() as conn:
        if external_id:
            existing = conn.execute("SELECT * FROM study_decks WHERE identity_id=? AND external_id=?",
                                    (identity_id, external_id)).fetchone()
            if existing is not None:
                conn.execute("UPDATE study_decks SET name=?,description=?,updated_at=? WHERE id=?",
                             (name, description, now, existing["id"]))
                row = conn.execute("SELECT * FROM study_decks WHERE id=?", (existing["id"],)).fetchone()
                return {"status": "updated", "deck": _deck_out(row, total=0, due=0)}
        cur = conn.execute(
            "INSERT INTO study_decks(identity_id,external_id,name,description,created_at,updated_at) VALUES(?,?,?,?,?,?)",
            (identity_id, external_id, name, description, now, now),
        )
        row = conn.execute("SELECT * FROM study_decks WHERE id=?", (cur.lastrowid,)).fetchone()
    return {"status": "created", "deck": _deck_out(row, total=0, due=0)}


def create_deck(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    result = _create_deck(db, identity_id, body)
    return {"ok": True, **result}


def update_deck(ctx, request):
    db = _db(ctx)
    deck_id = _int(request.params.get("deck_id"), "deck_id", required=True)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    rows = db.query("SELECT * FROM study_decks WHERE id=? AND identity_id=?", (deck_id, identity_id))
    if not rows:
        raise back_host.PluginHttpError(404, "卡组不存在。")
    name = str(body.get("name") or "").strip()[:120]
    if not name:
        raise back_host.PluginHttpError(400, "卡组名称不能为空。")
    description = str(body.get("description", rows[0]["description"]) or "").strip()[:1000]
    now = _iso(_now())
    with db.connect() as conn:
        conn.execute("UPDATE study_decks SET name=?,description=?,updated_at=? WHERE id=?",
                     (name, description, now, deck_id))
        row = conn.execute("SELECT * FROM study_decks WHERE id=?", (deck_id,)).fetchone()
        total, due = 0, 0
    return {"ok": True, "deck": _deck_out(row, total=total, due=due)}


def _normalize_card(raw, *, default_deck_id=None):
    if not isinstance(raw, dict):
        raise back_host.PluginHttpError(400, "卡片必须是对象。")
    card_type = str(raw.get("card_type", raw.get("type", "qa")) or "qa").strip().lower()
    if card_type in ("front_back", "basic", "flashcard"):
        card_type = "qa"
    if card_type not in CARD_TYPES:
        raise back_host.PluginHttpError(400, "card_type 只支持 qa / cloze / choice。")
    front = str(raw.get("front", raw.get("question", raw.get("text", ""))) or "").strip()
    if not front:
        raise back_host.PluginHttpError(400, "卡片 front 不能为空。")
    back = str(raw.get("back", raw.get("answer", "")) or "").strip()
    options_raw = raw.get("options", [])
    options = []
    if isinstance(options_raw, list):
        for idx, item in enumerate(options_raw[:12]):
            if isinstance(item, dict):
                options.append({"id": str(item.get("id") or chr(65 + idx))[:20],
                                "text": str(item.get("text") or item.get("label") or "")[:1000]})
            else:
                options.append({"id": chr(65 + idx), "text": str(item)[:1000]})
    deck_id = _int(raw.get("deck_id", default_deck_id), "deck_id", required=True)
    external_id = str(raw.get("external_id") or "").strip()[:120]
    source_question_id = _int(raw.get("source_question_id"), "source_question_id") if raw.get("source_question_id") else None
    checksum = hashlib.sha256(_dumps({"card_type": card_type, "front": front, "back": back, "options": options}).encode()).hexdigest()
    return {"card_type": card_type, "front": front[:10000], "back": back[:20000], "options": options,
            "deck_id": deck_id, "external_id": external_id, "source_question_id": source_question_id,
            "checksum": checksum}


def _create_card_conn(conn, identity_id, norm, now, *, dedupe=True):
    if dedupe:
        existing = conn.execute("SELECT * FROM study_cards WHERE deck_id=? AND checksum=? LIMIT 1",
                                (norm["deck_id"], norm["checksum"])).fetchone()
        if existing is not None:
            return existing["id"], "duplicate"
    cur = conn.execute(
        "INSERT INTO study_cards(deck_id,identity_id,card_type,front,back,options_json,source_question_id,external_id,"
        "checksum,status,reps,lapses,fsrs_json,due_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (norm["deck_id"], identity_id, norm["card_type"], norm["front"], norm["back"], _dumps(norm["options"]),
         norm["source_question_id"], norm["external_id"], norm["checksum"], "active", 0, 0, "", now, now, now),
    )
    return cur.lastrowid, "created"


def _card_out(row, *, deck_name=""):
    return {"id": row["id"], "deck_id": row["deck_id"], "deck_name": deck_name,
            "identity_id": row["identity_id"], "card_type": row["card_type"],
            "front": row["front"], "back": row["back"], "options": _loads(row["options_json"], []),
            "source_question_id": row["source_question_id"], "external_id": row["external_id"] or "",
            "status": row["status"], "reps": row["reps"], "lapses": row["lapses"],
            "due_at": row["due_at"], "last_review_at": row["last_review_at"], "last_rating": row["last_rating"],
            "fsrs": _loads(row["fsrs_json"], {}), "created_at": row["created_at"], "updated_at": row["updated_at"]}


def list_cards(ctx, request):
    db = _db(ctx)
    identity_id = _identity(ctx, db, request.query)
    deck_id = _int(request.query.get("deck_id"), "deck_id") if request.query.get("deck_id") else None
    sql = ("SELECT c.*, d.name AS deck_name FROM study_cards c JOIN study_decks d ON d.id=c.deck_id "
           "WHERE c.identity_id=?")
    params = [identity_id]
    if deck_id:
        sql += " AND c.deck_id=?"
        params.append(deck_id)
    sql += " ORDER BY c.due_at, c.id LIMIT 500"
    rows = db.query(sql, tuple(params))
    return {"identity_id": identity_id, "items": [_card_out(row, deck_name=row["deck_name"]) for row in rows]}


def create_card(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    norm = _normalize_card(body)
    deck = db.query("SELECT id FROM study_decks WHERE id=? AND identity_id=?", (norm["deck_id"], identity_id))
    if not deck:
        raise back_host.PluginHttpError(404, "卡组不存在。")
    if norm["source_question_id"]:
        q = db.query("SELECT id FROM study_questions WHERE id=? AND identity_id=?",
                     (norm["source_question_id"], identity_id))
        if not q:
            raise back_host.PluginHttpError(404, "来源题目不存在。")
    if norm["external_id"]:
        existing = db.query("SELECT id FROM study_cards WHERE deck_id=? AND external_id=?",
                            (norm["deck_id"], norm["external_id"]))
        if existing:
            raise back_host.PluginHttpError(409, "该卡组内 external_id 已存在。")
    now = _iso(_now())
    with db.connect() as conn:
        card_id, status = _create_card_conn(conn, identity_id, norm, now)
        row = conn.execute("SELECT * FROM study_cards WHERE id=?", (card_id,)).fetchone()
        deck_row = conn.execute("SELECT name FROM study_decks WHERE id=?", (norm["deck_id"],)).fetchone()
    return {"ok": True, "status": status, "card": _card_out(row, deck_name=deck_row["name"] if deck_row else "")}



def update_card(ctx, request):
    db = _db(ctx)
    card_id = _int(request.params.get("card_id"), "card_id", required=True)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    rows = db.query("SELECT * FROM study_cards WHERE id=? AND identity_id=?", (card_id, identity_id))
    if not rows:
        raise back_host.PluginHttpError(404, "卡片不存在。")
    old = rows[0]
    front = str(body.get("front", old["front"]) or "").strip()[:10000]
    if not front:
        raise back_host.PluginHttpError(400, "卡片 front 不能为空。")
    back = str(body.get("back", old["back"]) or "").strip()[:20000]
    card_type = str(body.get("card_type", old["card_type"]) or old["card_type"]).strip().lower()
    if card_type in ("front_back", "basic", "flashcard"):
        card_type = "qa"
    if card_type not in CARD_TYPES:
        raise back_host.PluginHttpError(400, "card_type 只支持 qa / cloze / choice。")
    options_raw = body.get("options", _loads(old["options_json"], []))
    options = []
    if isinstance(options_raw, list):
        for idx, item in enumerate(options_raw[:12]):
            if isinstance(item, dict):
                options.append({"id": str(item.get("id") or chr(65 + idx))[:20],
                                "text": str(item.get("text") or item.get("label") or "")[:1000]})
            else:
                options.append({"id": chr(65 + idx), "text": str(item)[:1000]})
    checksum = hashlib.sha256(_dumps({"card_type": card_type, "front": front, "back": back, "options": options}).encode()).hexdigest()
    now = _iso(_now())
    with db.connect() as conn:
        conn.execute(
            "UPDATE study_cards SET card_type=?,front=?,back=?,options_json=?,checksum=?,updated_at=? WHERE id=?",
            (card_type, front, back, _dumps(options), checksum, now, card_id),
        )
        row = conn.execute("SELECT * FROM study_cards WHERE id=?", (card_id,)).fetchone()
        deck_row = conn.execute("SELECT name FROM study_decks WHERE id=?", (old["deck_id"],)).fetchone()
    return {"ok": True, "card": _card_out(row, deck_name=deck_row["name"] if deck_row else "")}


def batch_decks(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    items = body.get("items", body.get("decks"))
    if not isinstance(items, list) or len(items) > 200:
        raise back_host.PluginHttpError(400, "items 必须是数组且最多 200 个卡组。")
    dry_run = bool(body.get("dry_run", False))
    upsert = bool(body.get("upsert", True))
    now = _iso(_now())
    results, summary = [], {"total": len(items), "decks_created": 0, "decks_updated": 0,
                            "cards_created": 0, "cards_skipped": 0, "errors": 0}
    with db.connect() as conn:
        for index, item in enumerate(items):
            if not isinstance(item, dict):
                summary["errors"] += 1
                results.append({"index": index, "status": "error", "error": "卡组项必须是对象"})
                continue
            try:
                name = str(item.get("name") or "").strip()[:120]
                if not name:
                    raise back_host.PluginHttpError(400, "name 不能为空。")
                external_id = str(item.get("external_id") or "").strip()[:120]
                description = str(item.get("description") or "").strip()[:1000]
                existing = None
                if external_id:
                    existing = conn.execute("SELECT * FROM study_decks WHERE identity_id=? AND external_id=?",
                                            (identity_id, external_id)).fetchone()
                if existing is None and not external_id:
                    existing = conn.execute("SELECT * FROM study_decks WHERE identity_id=? AND name=?",
                                            (identity_id, name)).fetchone()
                if existing is not None:
                    if existing["name"] != name or existing["description"] != description:
                        if dry_run:
                            summary["decks_updated"] += 1
                        else:
                            conn.execute("UPDATE study_decks SET name=?,description=?,external_id=?,updated_at=? WHERE id=?",
                                         (name, description, external_id or existing["external_id"], now, existing["id"]))
                            summary["decks_updated"] += 1
                    deck_id = existing["id"]
                    deck_status = "updated"
                else:
                    if dry_run:
                        deck_id = None
                        deck_status = "created"
                    else:
                        cur = conn.execute(
                            "INSERT INTO study_decks(identity_id,external_id,name,description,created_at,updated_at) "
                            "VALUES(?,?,?,?,?,?)",
                            (identity_id, external_id, name, description, now, now),
                        )
                        deck_id = cur.lastrowid
                        deck_status = "created"
                    summary["decks_created"] += 1
                cards = item.get("cards") or []
                if not isinstance(cards, list):
                    raise back_host.PluginHttpError(400, "cards 必须是数组。")
                for card_raw in cards:
                    card_raw = dict(card_raw) if isinstance(card_raw, dict) else {"front": str(card_raw)}
                    if deck_id is not None:
                        card_raw["deck_id"] = deck_id
                    else:
                        card_raw["deck_id"] = 0
                    norm = _normalize_card(card_raw)
                    if norm["source_question_id"]:
                        q = conn.execute("SELECT id FROM study_questions WHERE id=? AND identity_id=?",
                                         (norm["source_question_id"], identity_id)).fetchone()
                        if not q:
                            raise back_host.PluginHttpError(400, f"来源题目不存在: {norm['source_question_id']}")
                    if dry_run:
                        summary["cards_created"] += 1
                        continue
                    card_id, card_status = _create_card_conn(conn, identity_id, norm, now)
                    if card_status == "created":
                        summary["cards_created"] += 1
                    else:
                        summary["cards_skipped"] += 1
                results.append({"index": index, "status": deck_status, "deck_id": deck_id, "name": name,
                                "cards": len(cards)})
            except back_host.PluginHttpError as exc:
                summary["errors"] += 1
                results.append({"index": index, "status": "error", "error": exc.message})
    return {"ok": summary["errors"] == 0, "dry_run": dry_run, "identity_id": identity_id,
            "summary": summary, "results": results}


def batch_cards(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    items = body.get("items", body.get("cards"))
    if not isinstance(items, list) or len(items) > 1000:
        raise back_host.PluginHttpError(400, "items 必须是数组且最多 1000 张卡片。")
    now = _iso(_now())
    results, summary = [], {"total": len(items), "created": 0, "skipped": 0, "errors": 0}
    with db.connect() as conn:
        for index, raw in enumerate(items):
            try:
                norm = _normalize_card(raw)
                deck = conn.execute("SELECT id FROM study_decks WHERE id=? AND identity_id=?",
                                    (norm["deck_id"], identity_id)).fetchone()
                if deck is None:
                    raise back_host.PluginHttpError(404, "卡组不存在。")
                if norm["source_question_id"]:
                    q = conn.execute("SELECT id FROM study_questions WHERE id=? AND identity_id=?",
                                     (norm["source_question_id"], identity_id)).fetchone()
                    if q is None:
                        raise back_host.PluginHttpError(404, "来源题目不存在。")
                card_id, status = _create_card_conn(conn, identity_id, norm, now)
                if status == "created":
                    summary["created"] += 1
                else:
                    summary["skipped"] += 1
                results.append({"index": index, "status": status, "id": card_id, "deck_id": norm["deck_id"]})
            except back_host.PluginHttpError as exc:
                summary["errors"] += 1
                results.append({"index": index, "status": "error", "error": exc.message})
    return {"ok": summary["errors"] == 0, "identity_id": identity_id, "summary": summary, "results": results}


def cards_from_questions(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    deck_id = _int(body.get("deck_id"), "deck_id") if body.get("deck_id") else None
    if deck_id:
        if not db.query("SELECT id FROM study_decks WHERE id=? AND identity_id=?", (deck_id, identity_id)):
            raise back_host.PluginHttpError(404, "卡组不存在。")
    else:
        name = str(body.get("deck_name") or "题库卡片").strip()[:120] or "题库卡片"
        result = _create_deck(db, identity_id, {"name": name, "description": "由题库生成的复习卡片"})
        deck_id = result["deck"]["id"]
    max_cards = _int(body.get("limit", 100), "limit", minimum=1, maximum=500)
    if body.get("question_ids"):
        wanted = {int(x) for x in body["question_ids"]}
        rows = [row for row in db.query("SELECT * FROM study_questions WHERE identity_id=? AND status='active'", (identity_id,))
                if row["id"] in wanted]
    elif body.get("tag"):
        tag = str(body["tag"]).strip()
        rows = [row for row in db.query("SELECT * FROM study_questions WHERE identity_id=? AND status='active'", (identity_id,))
                if tag in _loads(row["tags_json"], [])]
        random.shuffle(rows)
    else:
        rows = db.query("SELECT * FROM study_questions WHERE identity_id=? AND status='active' ORDER BY RANDOM() LIMIT ?",
                        (identity_id, max_cards))
    rows = rows[:max_cards]
    now = _iso(_now())
    created, skipped = 0, 0
    with db.connect() as conn:
        for row in rows:
            payload = _payload_from_row(row)
            front = payload["stem"]["text"]
            if payload["question_type"] in CHOICE_TYPES:
                front += "\n" + "\n".join(f"{opt['id']}. {opt['text']}" for opt in payload["options"])
                card_type = "choice"
                correct = payload["answer"].get("option_ids") or []
                back = "正确答案：" + ", ".join(correct)
            elif payload["question_type"] == "true_false":
                card_type = "qa"
                back = "正确" if payload["answer"].get("value") else "错误"
            else:
                card_type = "qa"
                ans = payload["answer"]
                back = ans.get("reference") or " / ".join(ans.get("texts", [])) or ""
            if payload["explanation"]:
                back = (back + "\n\n" + payload["explanation"]).strip()
            # skip if a card sourced from this question already exists in this deck
            exists = conn.execute("SELECT id FROM study_cards WHERE deck_id=? AND source_question_id=? LIMIT 1",
                                  (deck_id, row["id"])).fetchone()
            if exists:
                skipped += 1
                continue
            norm = {
                "card_type": card_type, "front": front[:10000], "back": back[:20000],
                "options": payload["options"] if card_type == "choice" else [],
                "deck_id": deck_id, "external_id": "", "source_question_id": row["id"],
                "checksum": hashlib.sha256(_dumps({"source": row["id"], "front": front, "back": back}).encode()).hexdigest(),
            }
            # allow multiple questions with identical text in same deck: dedupe by source instead
            if conn.execute("SELECT id FROM study_cards WHERE deck_id=? AND source_question_id=?", (deck_id, row["id"])).fetchone():
                skipped += 1
                continue
            cur = conn.execute(
                "INSERT INTO study_cards(deck_id,identity_id,card_type,front,back,options_json,source_question_id,external_id,"
                "checksum,status,reps,lapses,fsrs_json,due_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (deck_id, identity_id, norm["card_type"], norm["front"], norm["back"], _dumps(norm["options"]),
                 row["id"], "", norm["checksum"], "active", 0, 0, "", now, now, now),
            )
            created += 1
    return {"ok": True, "deck_id": deck_id, "created": created, "skipped": skipped,
            "candidates": len(rows)}


def delete_deck(ctx, request):
    db = _db(ctx)
    deck_id = _int(request.params.get("deck_id"), "deck_id", required=True)
    identity_id = _identity(ctx, db, request.query or _body(request))
    rows = db.query("SELECT * FROM study_decks WHERE id=? AND identity_id=?", (deck_id, identity_id))
    if not rows:
        raise back_host.PluginHttpError(404, "卡组不存在。")
    db.execute("DELETE FROM study_decks WHERE id=?", (deck_id,))
    return {"ok": True, "deleted": True, "id": deck_id}


def delete_card(ctx, request):
    db = _db(ctx)
    card_id = _int(request.params.get("card_id"), "card_id", required=True)
    identity_id = _identity(ctx, db, request.query or _body(request))
    rows = db.query("SELECT * FROM study_cards WHERE id=? AND identity_id=?", (card_id, identity_id))
    if not rows:
        raise back_host.PluginHttpError(404, "卡片不存在。")
    db.execute("DELETE FROM study_cards WHERE id=?", (card_id,))
    return {"ok": True, "deleted": True, "id": card_id}


def review_queue(ctx, request):
    db = _db(ctx)
    identity_id = _identity(ctx, db, request.query)
    deck_id = _int(request.query.get("deck_id"), "deck_id") if request.query.get("deck_id") else None
    limit = _int(request.query.get("limit", 30), "limit", minimum=1, maximum=200)
    now = _iso(_now())
    sql = ("SELECT c.*, d.name AS deck_name FROM study_cards c JOIN study_decks d ON d.id=c.deck_id "
           "WHERE c.identity_id=? AND c.status='active' AND c.due_at<=?")
    params = [identity_id, now]
    if deck_id:
        sql += " AND c.deck_id=?"
        params.append(deck_id)
    sql += " ORDER BY c.due_at, c.id LIMIT ?"
    params.append(limit)
    rows = db.query(sql, tuple(params))
    return {"identity_id": identity_id, "now": now, "count": len(rows),
            "cards": [_card_out(row, deck_name=row["deck_name"]) for row in rows]}


def review_card(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    card_id = _int(body.get("card_id"), "card_id", required=True)
    rating_raw = str(body.get("rating", "")).strip().lower()
    rating_value = RATINGS.get(rating_raw)
    if not rating_value:
        raise back_host.PluginHttpError(400, "rating 只支持 again / hard / good / easy。")
    rows = db.query("SELECT c.*, d.name AS deck_name FROM study_cards c JOIN study_decks d ON d.id=c.deck_id "
                    "WHERE c.id=? AND c.identity_id=?", (card_id, identity_id))
    if not rows:
        raise back_host.PluginHttpError(404, "卡片不存在。")
    row = rows[0]
    scheduler = _scheduler()
    if row["fsrs_json"]:
        fsrs_card = FSRSCard.from_dict(_loads(row["fsrs_json"], {}))
        fsrs_card.card_id = card_id
    else:
        created = _parse_iso(row["created_at"]) or _now()
        fsrs_card = FSRSCard(card_id=card_id, due=created)
    prev = fsrs_card.to_dict()
    now = _now()
    try:
        updated_card, review_log = scheduler.review_card(fsrs_card, Rating(rating_value), review_datetime=now)
    except TypeError:
        # older/newer py-fsrs may expose a different keyword name
        updated_card, review_log = scheduler.review_card(fsrs_card, Rating(rating_value))
    next_json = updated_card.to_dict()
    due_at = updated_card.due.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    reps = int(row["reps"] or 0) + 1
    lapses = int(row["lapses"] or 0) + (1 if rating_value == 1 else 0)
    with db.connect() as conn:
        conn.execute(
            "UPDATE study_cards SET fsrs_json=?,due_at=?,reps=?,lapses=?,last_review_at=?,last_rating=?,updated_at=? "
            "WHERE id=?",
            (_dumps(next_json), due_at, reps, lapses, _iso(now), rating_value, _iso(now), card_id),
        )
        conn.execute(
            "INSERT INTO study_reviews(identity_id,card_id,rating,duration_ms,reviewed_at,prev_json,next_json) "
            "VALUES(?,?,?,?,?,?,?)",
            (identity_id, card_id, rating_value, int(body.get("duration_ms", 0) or 0), _iso(now),
             _dumps(prev), _dumps(next_json)),
        )
        updated = conn.execute("SELECT c.*, d.name AS deck_name FROM study_cards c JOIN study_decks d ON d.id=c.deck_id "
                               "WHERE c.id=?", (card_id,)).fetchone()
    interval_days = max(0, (updated_card.due - now).total_seconds() / 86400)
    ctx.emit("study.review.completed", {"identity_id": identity_id, "card_id": card_id, "rating": rating_value})
    out = _card_out(updated, deck_name=updated["deck_name"])
    out["interval_days"] = round(interval_days, 3)
    out["next_due"] = due_at
    return {"ok": True, "card": out, "rating": rating_value,
            "review_log": {"rating": review_log.rating.value if hasattr(review_log.rating, "value") else int(review_log.rating),
                           "reviewed_at": _iso(now)}}


def undo_review(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    card_id = _int(body.get("card_id"), "card_id", required=True)
    rows = db.query("SELECT * FROM study_cards WHERE id=? AND identity_id=?", (card_id, identity_id))
    if not rows:
        raise back_host.PluginHttpError(404, "卡片不存在。")
    card = rows[0]
    review = db.query("SELECT * FROM study_reviews WHERE card_id=? ORDER BY reviewed_at DESC, id DESC LIMIT 1",
                      (card_id,))
    if not review:
        raise back_host.PluginHttpError(400, "这张卡片还没有复习记录可撤销。")
    review_row = review[0]
    prev = _loads(review_row["prev_json"], {})
    due_at = (prev.get("due") or card["due_at"]) if prev else card["due_at"]
    if not isinstance(due_at, str):
        due_at = card["due_at"]
    else:
        due_at = due_at.replace("+00:00", "Z")
    reps = max(0, int(card["reps"] or 0) - 1)
    lapses = max(0, int(card["lapses"] or 0) - (1 if int(review_row["rating"] or 0) == 1 else 0))
    now = _iso(_now())
    with db.connect() as conn:
        conn.execute(
            "UPDATE study_cards SET fsrs_json=?,due_at=?,reps=?,lapses=?,last_review_at=?,last_rating=?,updated_at=? WHERE id=?",
            (_dumps(prev), due_at, reps, lapses,
             None if reps == 0 else card["last_review_at"], None if reps == 0 else card["last_rating"], now, card_id),
        )
        conn.execute("DELETE FROM study_reviews WHERE id=?", (review_row["id"],))
        updated = conn.execute("SELECT c.*, d.name AS deck_name FROM study_cards c JOIN study_decks d ON d.id=c.deck_id "
                               "WHERE c.id=?", (card_id,)).fetchone()
    return {"ok": True, "card": _card_out(updated, deck_name=updated["deck_name"]),
            "reverted_review_id": review_row["id"]}


# ------------------------------------------------------------------ exam templates


# ------------------------------------------------------------------ exam templates
def _normalize_template_spec(raw_spec, db=None, identity_id=None):
    spec = raw_spec if isinstance(raw_spec, dict) else {}
    duration = _int(spec.get("duration_minutes", 60), "duration_minutes", minimum=1, maximum=600)
    instructions = str(spec.get("instructions") or "").strip()[:5000]
    sections_raw = spec.get("sections")
    if sections_raw is None and spec.get("question_ids"):
        sections_raw = [{"title": "全部题目", "question_ids": spec.get("question_ids")}]
    if not isinstance(sections_raw, list) or not sections_raw:
        raise back_host.PluginHttpError(400, "考试模板至少需要一个 sections 分节。")
    sections = []
    for idx, raw in enumerate(sections_raw):
        if not isinstance(raw, dict):
            raise back_host.PluginHttpError(400, "sections 每项必须是对象。")
        title = str(raw.get("title") or f"第 {idx + 1} 部分").strip()[:120]
        score_per = float(raw.get("score_per", 5) or 0)
        if score_per <= 0 or score_per > 1000:
            raise back_host.PluginHttpError(400, "score_per 必须大于 0。")
        section = {"title": title, "score_per": score_per}
        if raw.get("question_ids"):
            if not isinstance(raw["question_ids"], list):
                raise back_host.PluginHttpError(400, "question_ids 必须是数组。")
            ids = []
            for item in raw["question_ids"]:
                qid = _int(item, "question_id", required=True)
                if db is not None and identity_id is not None:
                    if not db.query("SELECT id FROM study_questions WHERE id=? AND identity_id=?", (qid, identity_id)):
                        raise back_host.PluginHttpError(400, f"题目不存在或不属于该身份: {qid}")
                ids.append(qid)
            section["question_ids"] = ids
            section["count"] = len(ids)
        else:
            count = _int(raw.get("count"), "count", required=True, minimum=1, maximum=200)
            section["count"] = count
            if raw.get("tag"):
                section["tag"] = str(raw["tag"]).strip()[:40]
            if raw.get("question_type"):
                section["question_type"] = _question_type(raw["question_type"])
        sections.append(section)
    total_questions = sum(int(section.get("count") or 0) for section in sections)
    if total_questions <= 0:
        raise back_host.PluginHttpError(400, "考试题目数量必须大于 0。")
    if total_questions > 200:
        raise back_host.PluginHttpError(400, "单场考试最多 200 题。")
    out = {"duration_minutes": duration, "instructions": instructions, "sections": sections,
           "pass_score": spec.get("pass_score"), "randomize": bool(spec.get("randomize", False))}
    if spec.get("pass_score") is not None:
        out["pass_score"] = float(spec["pass_score"])
    return out


def _template_out(row):
    spec = _loads(row["spec_json"], {})
    total = sum(float(s.get("score_per", 0)) * int(s.get("count", 0) or len(s.get("question_ids", []) or []))
                for s in spec.get("sections", []))
    return {"id": row["id"], "identity_id": row["identity_id"], "title": row["title"],
            "description": row["description"] or "", "spec": spec, "version": row["version"],
            "question_count": sum(int(s.get("count") or len(s.get("question_ids") or [])) for s in spec.get("sections", [])),
            "total_score": total, "created_at": row["created_at"], "updated_at": row["updated_at"]}


def list_templates(ctx, request):
    db = _db(ctx)
    identity_id = _identity(ctx, db, request.query)
    rows = db.query("SELECT * FROM study_exam_templates WHERE identity_id=? ORDER BY updated_at DESC, id DESC",
                    (identity_id,))
    return {"identity_id": identity_id, "items": [_template_out(row) for row in rows]}


def create_template(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    title = str(body.get("title") or "").strip()[:120]
    if not title:
        raise back_host.PluginHttpError(400, "模板标题不能为空。")
    description = str(body.get("description") or "").strip()[:2000]
    spec = _normalize_template_spec(body.get("spec", body), db, identity_id)
    now = _iso(_now())
    with db.connect() as conn:
        cur = conn.execute(
            "INSERT INTO study_exam_templates(identity_id,title,description,spec_json,version,created_at,updated_at) "
            "VALUES(?,?,?,?,1,?,?)",
            (identity_id, title, description, _dumps(spec), now, now),
        )
        row = conn.execute("SELECT * FROM study_exam_templates WHERE id=?", (cur.lastrowid,)).fetchone()
    return {"ok": True, "status": "created", "template": _template_out(row)}


def update_template(ctx, request):
    db = _db(ctx)
    template_id = _int(request.params.get("template_id"), "template_id", required=True)
    body = _body(request)
    rows = db.query("SELECT * FROM study_exam_templates WHERE id=?", (template_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "考试模板不存在。")
    row = rows[0]
    identity_id = row["identity_id"]
    title = str(body.get("title", row["title"]) or "").strip()[:120]
    if not title:
        raise back_host.PluginHttpError(400, "模板标题不能为空。")
    description = str(body.get("description", row["description"]) or "").strip()[:2000]
    spec_raw = body.get("spec", _loads(row["spec_json"], {}))
    spec = _normalize_template_spec(spec_raw, db, identity_id)
    now = _iso(_now())
    with db.connect() as conn:
        conn.execute(
            "UPDATE study_exam_templates SET title=?,description=?,spec_json=?,version=version+1,updated_at=? WHERE id=?",
            (title, description, _dumps(spec), now, template_id),
        )
        updated = conn.execute("SELECT * FROM study_exam_templates WHERE id=?", (template_id,)).fetchone()
    return {"ok": True, "template": _template_out(updated)}


def delete_template(ctx, request):
    db = _db(ctx)
    template_id = _int(request.params.get("template_id"), "template_id", required=True)
    rows = db.query("SELECT id FROM study_exam_templates WHERE id=?", (template_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "考试模板不存在。")
    db.execute("DELETE FROM study_exam_templates WHERE id=?", (template_id,))
    return {"ok": True, "deleted": True, "id": template_id}


def _select_questions_for_sections(db, identity_id, spec):
    selected, scores, section_titles = [], [], []
    for section in spec["sections"]:
        if section.get("question_ids"):
            rows = []
            for qid in section["question_ids"]:
                found = db.query("SELECT * FROM study_questions WHERE id=? AND identity_id=? AND status='active'",
                                 (qid, identity_id))
                if not found:
                    raise back_host.PluginHttpError(400, f"题目已停用或不存在: {qid}")
                rows.append(found[0])
        else:
            rows = db.query("SELECT * FROM study_questions WHERE identity_id=? AND status='active'", (identity_id,))
            if section.get("tag"):
                tag = section["tag"]
                rows = [row for row in rows if tag in _loads(row["tags_json"], [])]
            if section.get("question_type"):
                rows = [row for row in rows if row["question_type"] == section["question_type"]]
            if spec.get("randomize", True):
                random.shuffle(rows)
            need = int(section.get("count") or 0)
            if len(rows) < need:
                raise back_host.PluginHttpError(400, f"分节「{section.get('title', '')}」题目不足：需要 {need} 题，当前筛选只有 {len(rows)} 题。")
            rows = rows[:need]
        for row in rows:
            selected.append(row)
            scores.append(float(section.get("score_per", 5)))
            section_titles.append(section.get("title", ""))
    return selected, scores, section_titles


def start_exam(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, body)
    template_id = _int(body.get("template_id"), "template_id") if body.get("template_id") else None
    template_row = None
    if template_id:
        rows = db.query("SELECT * FROM study_exam_templates WHERE id=? AND identity_id=?", (template_id, identity_id))
        if not rows:
            raise back_host.PluginHttpError(404, "考试模板不存在。")
        template_row = rows[0]
        spec = _loads(template_row["spec_json"], {})
        title = str(body.get("title") or template_row["title"])
    else:
        spec = _normalize_template_spec(body.get("spec", body), db, identity_id)
        title = str(body.get("title") or "临时考试").strip()[:120] or "临时考试"
    selected, scores, section_titles = _select_questions_for_sections(db, identity_id, spec)
    if not selected:
        raise back_host.PluginHttpError(400, "没有可用的题目。")
    now = _now()
    duration = int(spec.get("duration_minutes", 60))
    ends = now + timedelta(minutes=duration)
    max_score = round(sum(scores), 4)
    with db.connect() as conn:
        cur = conn.execute(
            "INSERT INTO study_attempts(identity_id,kind,ref_type,ref_id,title,mode,config_json,status,started_at,ends_at,max_score) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (identity_id, "exam", "exam_template" if template_id else "", template_id, title, "exam",
             _dumps({"spec": spec, "section_titles": section_titles}), "active", _iso(now), _iso(ends), max_score),
        )
        attempt_id = cur.lastrowid
        _create_attempt_items(conn, attempt_id, selected, section_scores=scores)
    return {"ok": True, "attempt": _attempt_detail(db, attempt_id)}



def export_data(ctx, request):
    """导出用户学习数据为 JSON 包（题库/卡组卡片/考试模板/错题本/练习与考试记录）。"""
    db = _db(ctx)
    identity_id = _identity(ctx, db, request.query or _body(request))
    now = _iso(_now())
    questions = [_question_out(row) for row in db.query(
        "SELECT * FROM study_questions WHERE identity_id=?", (identity_id,))]
    decks = []
    for row in db.query("SELECT * FROM study_decks WHERE identity_id=? ORDER BY id", (identity_id,)):
        cards = [_card_out(c) for c in db.query(
            "SELECT * FROM study_cards WHERE deck_id=? ORDER BY id", (row["id"],))]
        decks.append({**_deck_out(row), "cards": cards})
    templates = []
    for row in db.query("SELECT * FROM study_exam_templates WHERE identity_id=? ORDER BY id", (identity_id,)):
        t = _template_out(row)
        t.pop("identity_id", None)
        templates.append(t)
    wrong = []
    for row in db.query(
            "SELECT w.wrong_count,w.last_wrong_at,q.* FROM study_wrong_book w "
            "JOIN study_questions q ON q.id=w.question_id "
            "WHERE w.identity_id=? AND w.resolved_at IS NULL", (identity_id,)):
        item = _question_out(row)
        item.update({"wrong_count": row["wrong_count"], "last_wrong_at": row["last_wrong_at"]})
        wrong.append(item)
    attempts = []
    for row in db.query("SELECT * FROM study_attempts WHERE identity_id=? ORDER BY started_at DESC, id DESC",
                        (identity_id,)):
        attempts.append(_attempt_detail(db, row["id"]))
    return {
        "ok": True,
        "exported_at": now,
        "identity_id": identity_id,
        "schema_version": SCHEMA_VERSION,
        "questions": questions,
        "decks": decks,
        "exam_templates": templates,
        "wrong_book": wrong,
        "attempts": attempts,
    }


# ------------------------------------------------------------------ register
ROUTE_FUNCS = [
    ("GET", "/v1/openapi.json", openapi),
    ("GET", "/v1/guide", guide),
    ("GET", "/v1/context", context),
    ("GET", "/v1/questions", list_questions),
    ("POST", "/v1/questions", create_question),
    ("POST", "/v1/questions/batch", batch_questions),
    ("POST", "/v1/questions/import", import_questions),
    ("GET", "/v1/questions/{question_id}", get_question),
    ("PUT", "/v1/questions/{question_id}", update_question),
    ("DELETE", "/v1/questions/{question_id}", delete_question),
    ("POST", "/v1/questions/{question_id}/check", check_question),
    ("GET", "/v1/wrong-book", list_wrong_book),
    ("DELETE", "/v1/wrong-book/{question_id}", delete_wrong_book),
    ("POST", "/v1/practice/start", start_practice),
    ("GET", "/v1/decks", list_decks),
    ("POST", "/v1/decks", create_deck),
    ("PUT", "/v1/decks/{deck_id}", update_deck),
    ("POST", "/v1/decks/batch", batch_decks),
    ("DELETE", "/v1/decks/{deck_id}", delete_deck),
    ("GET", "/v1/cards", list_cards),
    ("POST", "/v1/cards", create_card),
    ("PUT", "/v1/cards/{card_id}", update_card),
    ("POST", "/v1/cards/batch", batch_cards),
    ("POST", "/v1/cards/from-questions", cards_from_questions),
    ("DELETE", "/v1/cards/{card_id}", delete_card),
    ("GET", "/v1/review/queue", review_queue),
    ("POST", "/v1/reviews", review_card),
    ("POST", "/v1/reviews/undo", undo_review),
    ("GET", "/v1/export", export_data),
    ("GET", "/v1/exam-templates", list_templates),
    ("POST", "/v1/exam-templates", create_template),
    ("PUT", "/v1/exam-templates/{template_id}", update_template),
    ("DELETE", "/v1/exam-templates/{template_id}", delete_template),
    ("POST", "/v1/exams/start", start_exam),
    ("GET", "/v1/attempts", list_attempts),
    ("GET", "/v1/attempts/{attempt_id}", get_attempt),
    ("POST", "/v1/attempts/{attempt_id}/answer", answer_attempt),
    ("POST", "/v1/attempts/{attempt_id}/self-grade", self_grade_attempt),
    ("POST", "/v1/attempts/{attempt_id}/submit", submit_attempt),
]


def register(ctx):
    for method, path, handler in ROUTE_FUNCS:
        ctx.route(method, path, handler)
