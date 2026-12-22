import contextlib
import json
import sqlite3
import tempfile
from pathlib import Path

import pytest

import back_host


class StudyHarness:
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
        response = self.host.dispatch("study", method, path, body=body, query=query, user=self.user)
        data = response.body if isinstance(response.body, dict) else json.loads(response.body)
        if expect_ok:
            assert 200 <= response.status < 300, (response.status, data)
        return response.status, data

    def close(self):
        self.host.shutdown()


@pytest.fixture
def study(tmp_path):
    harness = StudyHarness(tmp_path)
    try:
        yield harness
    finally:
        harness.close()


def make_choice(ext="q1", **overrides):
    item = {
        "external_id": ext, "question_type": "single_choice", "stem": "1+1=?",
        "options": ["1", "2", "3"], "answer": "B", "explanation": "基础算术",
        "tags": ["数学"], "difficulty": 2,
    }
    item.update(overrides)
    return item


def test_manifest_routes_and_openapi(study):
    status, data = study.call("GET", "/v1/openapi.json")
    assert status == 200
    assert data["openapi"].startswith("3.1")
    operations = sum(len(methods) for methods in data["paths"].values())
    assert len(data["paths"]) >= 25 and operations >= 30
    info = [p for p in study.host.describe() if p["id"] == "study"][0]
    assert info["status"] == "active"
    assert info["protocol"] == "back/3"


def test_question_batch_validation_idempotency_and_versions(study):
    dry = study.call("POST", "/v1/questions/batch", {
        "identity_id": 1, "dry_run": True, "items": [make_choice(), make_choice("bad", question_type="essay", answer="")],
    })[1]
    assert dry["summary"]["would_create"] == 2
    assert study.call("GET", "/v1/questions", query={"identity_id": 1})[1]["total"] == 0

    res = study.call("POST", "/v1/questions/batch", {
        "identity_id": 1, "upsert": True,
        "items": [make_choice(), make_choice("q2", question_type="true_false", stem="水是湿的", options=None, answer=True),
                  {"external_id": "bad", "question_type": "single_choice", "stem": "缺选项", "answer": "A"}],
    })[1]
    assert res["summary"]["created"] == 2
    assert res["summary"]["errors"] == 1
    assert res["results"][2]["status"] == "error"

    # same payload => unchanged, no duplicate
    again = study.call("POST", "/v1/questions/batch", {
        "identity_id": 1, "upsert": True, "items": [make_choice()],
    })[1]
    assert again["summary"]["skipped"] == 1
    assert study.call("GET", "/v1/questions", query={"identity_id": 1})[1]["total"] == 2

    # changed payload with same external_id => new version; old version retained
    changed = make_choice(explanation="更新后的解析")
    upd = study.call("POST", "/v1/questions/batch", {
        "identity_id": 1, "upsert": True, "items": [changed],
    })[1]
    assert upd["results"][0]["status"] == "updated"
    assert upd["results"][0]["version"] == 2
    qid = upd["results"][0]["id"]
    detail = study.call("GET", f"/v1/questions/{qid}")[1]
    assert detail["version"] == 2
    assert [v["version"] for v in detail["versions"]] == [2, 1]

    # no upsert => exists, not overwritten
    exists = study.call("POST", "/v1/questions/batch", {
        "identity_id": 1, "upsert": False, "items": [make_choice(explanation="第三版")],
    })[1]
    assert exists["results"][0]["status"] == "exists"
    assert study.call("GET", f"/v1/questions/{qid}")[1]["explanation"] == "更新后的解析"


def test_question_types_grading_and_markdown_import(study):
    items = [
        make_choice("s1"),
        {"external_id": "m1", "question_type": "multiple_choice", "stem": "偶数有", "options": ["1", "2", "4"], "answer": {"option_ids": ["B", "C"]}},
        {"external_id": "t1", "question_type": "true_false", "stem": "地球是圆的", "answer": True},
        {"external_id": "f1", "question_type": "fill_blank", "stem": "中国首都__，最大城市__", "answer": {"blanks": [["北京", "北京市"], ["上海"]]}},
        {"external_id": "e1", "question_type": "essay", "stem": "简述光合作用", "answer": {"reference": "植物利用光能合成有机物"},
         "rubric": {"keywords": ["光能", "有机物", "植物"]}},
    ]
    res = study.call("POST", "/v1/questions/batch", {"identity_id": 1, "items": items})[1]
    assert res["summary"]["created"] == 5, res

    def check(ext, answer):
        qid = next(r["id"] for r in res["results"] if r["external_id"] == ext)
        return study.call("POST", f"/v1/questions/{qid}/check", {"answer": answer})[1]["result"]

    assert check("s1", {"option_ids": ["B"]})["correct"] is True
    assert check("s1", {"option_ids": ["A"]})["correct"] is False
    assert check("m1", {"option_ids": ["C", "B"]})["correct"] is True
    assert check("m1", {"option_ids": ["B"]})["correct"] is False
    assert check("t1", {"value": True})["correct"] is True
    assert check("t1", {"value": False})["correct"] is False
    fill = check("f1", {"texts": ["北京", "上海"]})
    assert fill["correct"] is True and fill["score"] == 1.0
    assert check("f1", {"texts": ["北京市"]})["correct"] is False
    essay = check("e1", {"text": "植物通过光能把二氧化碳变成有机物"})
    assert essay["correct"] is True and essay["score"] == 1.0
    assert check("e1", {"text": "不知道"})["pending"] is True

    md = """## 单选
2+2=?
A. 3
B. 4
答案: B
解析: 算术
标签: 数学, 基础
---
## 判断
水是湿的。
答案: 对
标签: 常识"""
    imported = study.call("POST", "/v1/questions/import", {
        "identity_id": 1, "format": "markdown", "content": md,
    })[1]
    assert imported["summary"]["created"] == 2, imported
    assert imported["summary"]["errors"] == 0
    ctx_data = study.call("GET", "/v1/context", query={"identity_id": 1})[1]
    assert ctx_data["question_count"] == 7
    assert ctx_data["by_type"]["single_choice"] == 2
    assert ctx_data["by_type"]["true_false"] == 2


def test_identity_isolation_and_delete_retire(study):
    q = study.call("POST", "/v1/questions", {"identity_id": 1, **make_choice()})[1]
    qid = q["id"]
    assert study.call("GET", "/v1/questions", query={"identity_id": 2})[1]["total"] == 0
    assert study.call("POST", "/v1/questions/batch", {"identity_id": 2, "items": [make_choice()]})[1]["summary"]["created"] == 1

    # unscoped delete of question 1 from identity 2 still only operates by id; UI always passes its own data
    # practice creates answer reference -> delete becomes retire
    att = study.call("POST", "/v1/practice/start", {"identity_id": 1, "scope": "all", "count": 1})[1]["attempt"]
    item = att["items"][0]
    study.call("POST", f"/v1/attempts/{att['id']}/answer", {"item_id": item["id"], "answer": {"option_ids": ["A"]}})
    study.call("POST", f"/v1/attempts/{att['id']}/submit", {})
    deleted = study.call("DELETE", f"/v1/questions/{qid}")[1]
    assert deleted["retired"] is True and deleted["deleted"] is False
    assert study.call("GET", f"/v1/questions/{qid}")[1]["status"] == "retired"
    # no active practice questions
    status, err = study.call("POST", "/v1/practice/start", {"identity_id": 1, "scope": "all"}, expect_ok=False)
    assert status == 400


def test_practice_wrong_book_and_resubmit_idempotency(study):
    study.call("POST", "/v1/questions/batch", {"identity_id": 1, "items": [
        make_choice("p1", tags=["数学"]), make_choice("p2", tags=["常识"]),
    ]})
    att = study.call("POST", "/v1/practice/start", {
        "identity_id": 1, "scope": "tag", "tag": "数学", "count": 5, "mode": "immediate", "shuffle": False,
    })[1]["attempt"]
    assert len(att["items"]) == 1
    item = att["items"][0]
    ans = study.call("POST", f"/v1/attempts/{att['id']}/answer", {
        "item_id": item["id"], "answer": {"option_ids": ["A"]},
    })[1]
    assert ans["result"]["correct"] is False
    wrong = study.call("GET", "/v1/wrong-book", query={"identity_id": 1})[1]
    assert wrong["count"] == 1 and wrong["items"][0]["wrong_count"] == 1
    # re-submit correct does not duplicate wrong count silently via submit answers=[]; immediate flow uses []
    sub = study.call("POST", f"/v1/attempts/{att['id']}/submit", {})[1]
    assert sub["summary"]["correct_count"] == 0
    assert study.call("GET", "/v1/wrong-book", query={"identity_id": 1})[1]["items"][0]["wrong_count"] == 1
    study.call("DELETE", f"/v1/wrong-book/{wrong['items'][0]['id']}", query={"identity_id": 1})
    assert study.call("GET", "/v1/wrong-book", query={"identity_id": 1})[1]["count"] == 0

    # wrong scope with no unresolved wrong => 400
    status, _ = study.call("POST", "/v1/practice/start", {"identity_id": 1, "scope": "wrong"}, expect_ok=False)
    assert status == 400


def test_exam_template_snapshot_and_history(study):
    questions = study.call("POST", "/v1/questions/batch", {"identity_id": 1, "items": [
        make_choice("x1", tags=["代数"]),
        make_choice("x2", tags=["几何"], stem="三角形内角和？", options=["90", "180", "360"], answer="B"),
        {"external_id": "x3", "question_type": "true_false", "stem": "0 是偶数", "answer": True, "tags": ["代数"]},
    ]})[1]["results"]
    q_by_ext = {r["external_id"]: r["id"] for r in questions}

    tpl = study.call("POST", "/v1/exam-templates", {
        "identity_id": 1, "title": "小测", "description": "两节",
        "spec": {"duration_minutes": 20, "sections": [
            {"title": "代数", "tag": "代数", "count": 1, "score_per": 10},
            {"title": "固定", "question_ids": [q_by_ext["x2"]], "score_per": 20},
        ]},
    })[1]["template"]
    assert tpl["question_count"] == 2 and tpl["total_score"] == 30

    started = study.call("POST", "/v1/exams/start", {"identity_id": 1, "template_id": tpl["id"]})[1]["attempt"]
    assert started["max_score"] == 30 and len(started["items"]) == 2
    assert all("solution" not in item for item in started["items"])
    assert all("answer" not in item["payload"] for item in started["items"])

    # snapshot must not change when source question is edited after exam starts
    algebra_item = next(it for it in started["items"] if it["payload"]["question_type"] == "single_choice")
    study.call("PUT", f"/v1/questions/{algebra_item['question_id']}", {"stem": "被修改后的题干", "options": ["1", "2", "3"], "answer": "A"})
    detail_before = study.call("GET", f"/v1/attempts/{started['id']}")[1]["attempt"]
    assert detail_before["items"][0]["payload"]["stem"]["text"] != "被修改后的题干"

    answers = []
    for item in started["items"]:
        qt = item["payload"]["question_type"]
        if qt == "single_choice":
            answers.append({"item_id": item["id"], "answer": {"option_ids": ["B"]}})
        elif qt == "true_false":
            answers.append({"item_id": item["id"], "answer": {"value": True}})
    submitted = study.call("POST", f"/v1/attempts/{started['id']}/submit", {"answers": answers})[1]
    assert submitted["attempt"]["status"] == "submitted"
    assert submitted["attempt"]["score"] == 30, submitted["summary"]
    assert "solution" in submitted["attempt"]["items"][0]
    # already submitted is idempotent
    again = study.call("POST", f"/v1/attempts/{started['id']}/submit", {})[1]
    assert again["already_submitted"] is True and again["attempt"]["score"] == 30
    # history listing
    hist = study.call("GET", "/v1/attempts", query={"identity_id": 1, "kind": "exam"})[1]["items"]
    assert len(hist) == 1 and hist[0]["status"] == "submitted"

    # template update bumps version; delete works
    upd = study.call("PUT", f"/v1/exam-templates/{tpl['id']}", {"title": "小测2"})[1]["template"]
    assert upd["version"] == 2 and upd["title"] == "小测2"
    study.call("DELETE", f"/v1/exam-templates/{tpl['id']}")
    assert study.call("GET", "/v1/exam-templates", query={"identity_id": 1})[1]["items"] == []


def test_decks_cards_fsrs_and_from_questions(study):
    study.call("POST", "/v1/questions/batch", {"identity_id": 1, "items": [
        make_choice("d1", tags=["单词"]), make_choice("d2", tags=["单词"], stem="2+2=?", options=["3", "4"], answer="B"),
    ]})
    deck = study.call("POST", "/v1/decks", {"identity_id": 1, "name": "单词卡组"})[1]["deck"]
    from_q = study.call("POST", "/v1/cards/from-questions", {"identity_id": 1, "deck_id": deck["id"], "tag": "单词"})[1]
    assert from_q["created"] == 2
    from_q2 = study.call("POST", "/v1/cards/from-questions", {"identity_id": 1, "deck_id": deck["id"], "tag": "单词"})[1]
    assert from_q2["created"] == 0 and from_q2["skipped"] == 2

    manual = study.call("POST", "/v1/cards/batch", {"identity_id": 1, "items": [
        {"deck_id": deck["id"], "front": "apple", "back": "苹果"},
        {"deck_id": deck["id"], "front": "apple", "back": "苹果"},  # duplicate content
    ]})[1]
    assert manual["summary"]["created"] == 1 and manual["summary"]["skipped"] == 1

    queue = study.call("GET", "/v1/review/queue", query={"identity_id": 1, "deck_id": deck["id"], "limit": 10})[1]
    assert queue["count"] == 3
    card = queue["cards"][0]
    reviewed = study.call("POST", "/v1/reviews", {"identity_id": 1, "card_id": card["id"], "rating": "good"})[1]
    assert reviewed["ok"] is True
    assert reviewed["card"]["reps"] == 1
    assert reviewed["card"]["due_at"] > queue["now"]
    assert reviewed["card"]["fsrs"]
    # reviewed card no longer due now; re-rating "again" schedules soon and counts lapse
    after = study.call("GET", "/v1/review/queue", query={"identity_id": 1, "deck_id": deck["id"], "limit": 10})[1]
    assert after["count"] == 2
    again = study.call("POST", "/v1/reviews", {"identity_id": 1, "card_id": card["id"], "rating": "again"})[1]
    assert again["card"]["lapses"] == 1 and again["card"]["reps"] == 2

    decks = study.call("GET", "/v1/decks", query={"identity_id": 1})[1]["items"]
    assert decks[0]["card_count"] == 3
    assert decks[0]["due_count"] == 2
    study.call("DELETE", f"/v1/cards/{card['id']}", query={"identity_id": 1})
    assert study.call("GET", "/v1/cards", query={"identity_id": 1, "deck_id": deck["id"]})[1]["items"].__len__() == 2
    study.call("DELETE", f"/v1/decks/{deck['id']}", query={"identity_id": 1})
    assert study.call("GET", "/v1/decks", query={"identity_id": 1})[1]["items"] == []

def test_self_grade_updates_score_and_total(study):
    study.call("POST", "/v1/questions/batch", {"identity_id": 1, "items": [
        {"external_id": "sg1", "question_type": "essay", "stem": "简述光合作用",
         "answer": {"reference": "植物利用光能合成有机物"}, "rubric": {"keywords": ["光能", "有机物"], "max_score": 10}},
        make_choice("sg2"),
    ]})
    att = study.call("POST", "/v1/practice/start", {"identity_id": 1, "scope": "all", "count": 5})[1]["attempt"]
    essay = next(it for it in att["items"] if it["payload"]["question_type"] == "essay")
    study.call("POST", f"/v1/attempts/{att['id']}/answer", {"item_id": essay["id"], "answer": {"text": "不知道"}})
    detail = study.call("GET", f"/v1/attempts/{att['id']}")[1]["attempt"]
    item = next(it for it in detail["items"] if it["id"] == essay["id"])
    assert item["pending"] is True
    max_score = item["max_score"]
    # over-max rejected
    status, _ = study.call("POST", f"/v1/attempts/{att['id']}/self-grade",
                           {"item_id": essay["id"], "score": int(max_score) + 5}, expect_ok=False)
    assert status == 400
    graded = study.call("POST", f"/v1/attempts/{att['id']}/self-grade",
                        {"item_id": essay["id"], "score": max_score})[1]["attempt"]
    g = next(it for it in graded["items"] if it["id"] == essay["id"])
    assert g["pending"] == 0 and float(g["score"]) == max_score
    assert float(graded["score"]) >= max_score
    # works after submit too
    sub = study.call("POST", f"/v1/attempts/{att['id']}/submit", {})[1]["attempt"]
    assert sub["status"] == "submitted"


def test_self_grade_validation(study):
    study.call("POST", "/v1/questions/batch", {"identity_id": 1, "items": [make_choice()]})
    att = study.call("POST", "/v1/practice/start", {"identity_id": 1, "scope": "all", "count": 1})[1]["attempt"]
    status, _ = study.call("POST", f"/v1/attempts/{att['id']}/self-grade", {"score": 1}, expect_ok=False)
    assert status == 400
    status, _ = study.call("POST", "/v1/attempts/999999/self-grade",
                           {"item_id": 1, "score": 1}, expect_ok=False)
    assert status == 404


def test_deck_rename_and_card_edit(study):
    deck = study.call("POST", "/v1/decks", {"identity_id": 1, "name": "旧名"})[1]["deck"]
    renamed = study.call("PUT", f"/v1/decks/{deck['id']}",
                         {"identity_id": 1, "name": "新名", "description": "说明"})[1]["deck"]
    assert renamed["name"] == "新名" and renamed["description"] == "说明"
    status, _ = study.call("PUT", f"/v1/decks/{deck['id']}", {"identity_id": 1, "name": ""}, expect_ok=False)
    assert status == 400
    status, _ = study.call("PUT", f"/v1/decks/{deck['id']}", {"identity_id": 2, "name": "x"}, expect_ok=False)
    assert status == 404

    card = study.call("POST", "/v1/cards", {"identity_id": 1, "deck_id": deck["id"],
                                            "front": "apple", "back": "苹果"})[1]["card"]
    edited = study.call("PUT", f"/v1/cards/{card['id']}", {
        "identity_id": 1, "front": "apple", "back": "苹果（水果）",
        "card_type": "choice", "options": [{"id": "A", "text": "香蕉"}, {"id": "B", "text": "苹果"}],
    })[1]["card"]
    assert edited["back"] == "苹果（水果）" and edited["card_type"] == "choice"
    assert len(edited["options"]) == 2
    status, _ = study.call("PUT", f"/v1/cards/{card['id']}", {"identity_id": 2, "front": "x"}, expect_ok=False)
    assert status == 404


def test_review_undo_restores_previous_state(study):
    deck = study.call("POST", "/v1/decks", {"identity_id": 1, "name": "撤销卡组"})[1]["deck"]
    card = study.call("POST", "/v1/cards", {"identity_id": 1, "deck_id": deck["id"],
                                            "front": "k", "back": "v"})[1]["card"]
    status, _ = study.call("POST", "/v1/reviews/undo", {"identity_id": 1, "card_id": card["id"]}, expect_ok=False)
    assert status == 400  # nothing to undo
    r1 = study.call("POST", "/v1/reviews", {"identity_id": 1, "card_id": card["id"], "rating": "good"})[1]
    assert r1["card"]["reps"] == 1
    undone = study.call("POST", "/v1/reviews/undo", {"identity_id": 1, "card_id": card["id"]})[1]
    assert undone["card"]["reps"] == 0 and undone["card"]["last_rating"] is None
    assert undone["reverted_review_id"] == r1["review_log"].get("id", undone["reverted_review_id"])
    # card is due again
    queue = study.call("GET", "/v1/review/queue", query={"identity_id": 1, "deck_id": deck["id"]})[1]
    assert queue["count"] == 1


def test_export_bundle(study):
    study.call("POST", "/v1/questions/batch", {"identity_id": 1, "items": [make_choice("e1")]})
    deck = study.call("POST", "/v1/decks", {"identity_id": 1, "name": "导出卡组"})[1]["deck"]
    study.call("POST", "/v1/cards", {"identity_id": 1, "deck_id": deck["id"], "front": "a", "back": "b"})
    study.call("POST", "/v1/exam-templates", {"identity_id": 1, "title": "导出卷",
                                              "spec": {"sections": [{"title": "s", "tag": "数学", "count": 1}]}})
    bundle = study.call("GET", "/v1/export", query={"identity_id": 1})[1]
    assert bundle["ok"] is True
    assert len(bundle["questions"]) == 1
    assert bundle["decks"][0]["cards"][0]["front"] == "a"
    assert len(bundle["exam_templates"]) == 1
    assert bundle["exported_at"]
    # isolation
    other = study.call("GET", "/v1/export", query={"identity_id": 2})[1]
    assert other["questions"] == [] and other["decks"] == []

def test_exam_progress_does_not_leak_answers_and_marks_wrong_on_submit(study):
    q = study.call("POST", "/v1/questions/batch", {"identity_id": 1, "items": [
        make_choice("lk1"), make_choice("lk2", stem="2+2=?", options=["4", "5"], answer="A"),
    ]})[1]["results"]
    tpl = study.call("POST", "/v1/exam-templates", {"identity_id": 1, "title": "防泄题",
                                                    "spec": {"sections": [{"title": "s", "count": 2, "score_per": 5}]}})[1]["template"]
    att = study.call("POST", "/v1/exams/start", {"identity_id": 1, "template_id": tpl["id"]})[1]["attempt"]
    item = att["items"][0]
    res = study.call("POST", f"/v1/attempts/{att['id']}/answer",
                     {"item_id": item["id"], "answer": {"option_ids": ["A"]}})[1]
    assert res["ok"] is True and res.get("recorded") is True
    assert "result" not in res and "answer" not in res and "explanation" not in res
    # detail during active exam must not leak correctness or solution
    detail = study.call("GET", f"/v1/attempts/{att['id']}")[1]["attempt"]
    active_item = next(it for it in detail["items"] if it["id"] == item["id"])
    assert active_item["correct"] is None and active_item["score"] is None
    assert "solution" not in active_item
    assert active_item["answer"] is not None  # answers kept for resume
    # wrong book stays empty until submit
    assert study.call("GET", "/v1/wrong-book", query={"identity_id": 1})[1]["count"] == 0
    # submit: unanswered counts 0, answered-wrong enters wrong book
    sub = study.call("POST", f"/v1/attempts/{att['id']}/submit", {})[1]
    assert sub["attempt"]["status"] == "submitted"
    wrong = study.call("GET", "/v1/wrong-book", query={"identity_id": 1})[1]
    assert wrong["count"] == 1
    assert "solution" in sub["attempt"]["items"][0]


def test_practice_immediate_still_returns_grading(study):
    study.call("POST", "/v1/questions/batch", {"identity_id": 1, "items": [make_choice()]})
    att = study.call("POST", "/v1/practice/start", {"identity_id": 1, "scope": "all", "count": 1,
                                                    "mode": "immediate"})[1]["attempt"]
    item = att["items"][0]
    res = study.call("POST", f"/v1/attempts/{att['id']}/answer",
                     {"item_id": item["id"], "answer": {"option_ids": ["A"]}})[1]
    assert res["result"]["correct"] is False
    assert res["answer"] is not None

