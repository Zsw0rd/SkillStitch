"""Disposable PostgreSQL schema, RLS, rollback and multi-connection concurrency checks.

Run only against a loopback database named voidfill_ci/voidfill_test. Requires
psycopg[binary]. Supabase Auth is a small fixture; Cron is not simulated/tested.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import time
from urllib.parse import urlparse
from uuid import uuid4

import psycopg
from psycopg.types.json import Jsonb

ROOT = Path(__file__).resolve().parents[1]


def check_learning_engine_v2_concurrency(uri, skill):
    """V2 grading and adaptive CAS across independent connections (PGlite covered one connection only)."""
    replay_user, distinct_user, session_user = (str(uuid4()) for _ in range(3))
    with psycopg.connect(uri, autocommit=True) as db:
        for user in (replay_user, distinct_user, session_user):
            db.execute("insert into auth.users(id) values(%s)", (user,))

    def commit_v2(user, submission):
        grade = {"assessmentId": submission, "metadata": {"purpose": "practice", "difficulty": 2},
                 "correct": 1, "total": 2, "score": 50,
                 "review": [{"id": "v2c-q1", "selected_index": 1, "correct_index": 1, "is_correct": True},
                            {"id": "v2c-q2", "selected_index": 0, "correct_index": 2, "is_correct": False}],
                 "skills": [{"skill_id": skill, "skill_name": "Synthetic", "correct": 1, "total": 2, "score": 50}]}
        evidence = [{"question_id": "v2c-q1", "skill_id": skill, "difficulty": 2, "selected_index": 1,
                     "is_correct": True, "review_key": "v2c-obj-1"},
                    {"question_id": "v2c-q2", "skill_id": skill, "difficulty": 3, "selected_index": 0,
                     "is_correct": False, "review_key": "v2c-obj-2"}]
        with psycopg.connect(uri, autocommit=True) as connection:
            return connection.execute("select public.vf_commit_assessment_v2(%s,%s,%s,%s,%s)",
                                      (submission, user, Jsonb(grade), Jsonb({"v2c-q1": 1, "v2c-q2": 0}),
                                       Jsonb(evidence))).fetchone()[0]

    shared = str(uuid4())
    with ThreadPoolExecutor(max_workers=12) as pool:
        replay = list(pool.map(lambda _: commit_v2(replay_user, shared), range(12)))
        distinct = list(pool.map(lambda _: commit_v2(distinct_user, str(uuid4())), range(12)))
    assert all(result == replay[0] for result in replay), "Concurrent v2 replay returned differing results"
    with psycopg.connect(uri, autocommit=True) as db:
        def one(sql, *args):
            return db.execute(sql, args).fetchone()[0]
        assert one("select count(*) from public.vf_submission_ledger where user_id=%s and status='completed'", replay_user) == 1
        assert one("select count(*) from public.practice_attempts where user_id=%s", replay_user) == 1, "v2 replay awarded twice"
        assert one("select count(*) from public.question_exposures where user_id=%s and answered_at is not null", replay_user) == 2, \
            "v2 replay recorded duplicate evidence"
        # A replay that re-ran the schedule update would advance the correct key past step 0.
        assert db.execute("select review_key, step from public.user_review_schedule where user_id=%s order by review_key",
                          (replay_user,)).fetchall() == [("v2c-obj-1", 0), ("v2c-obj-2", 0)], "v2 replay advanced the review schedule"
        assert one("select count(*) from public.vf_submission_ledger where user_id=%s and status='completed'", distinct_user) == 12
        assert one("select count(*) from public.practice_attempts where user_id=%s", distinct_user) == 12, "Concurrent v2 commits lost attempts"
        assert one("select count(*) from public.question_exposures where user_id=%s and answered_at is not null", distinct_user) == 24, \
            "Concurrent v2 commits lost evidence"
        # 12 serialized commits: the correct key goes 0 then +1 per commit, capped at 5; the wrong key stays at 0.
        assert db.execute("select review_key, step from public.user_review_schedule where user_id=%s order by review_key",
                          (distinct_user,)).fetchall() == [("v2c-obj-1", 5), ("v2c-obj-2", 0)], "Concurrent v2 commits lost schedule updates"
        assert sorted(result["xp_total"] for result in distinct) == [33 * n for n in range(1, 13)], "Concurrent v2 commits lost XP"
        session = one("insert into public.assessment_sessions(user_id, skill_id, purpose, state, expires_at) "
                      "values(%s,%s,'adaptive','{}',now() + interval '1 day') returning id", session_user, skill)

    def advance(args):
        attempt, expected = args
        with psycopg.connect(uri, autocommit=True) as connection:
            return connection.execute("select public.vf_advance_assessment_session(%s,%s,%s,%s)",
                                      (session, session_user, expected, Jsonb({"attempt": attempt}))).fetchone()[0]

    for expected in (0, 1):
        with ThreadPoolExecutor(max_workers=8) as pool:
            wins = list(pool.map(advance, [(n, expected) for n in range(8)]))
        assert sum(wins) == 1, "Concurrent adaptive advance did not elect exactly one winner"
        with psycopg.connect(uri, autocommit=True) as db:
            assert db.execute("select step from public.assessment_sessions where id=%s", (session,)).fetchone()[0] == expected + 1
    with psycopg.connect(uri, autocommit=True) as db:
        db.execute("delete from auth.users where id = any(%s::uuid[])", ([replay_user, distinct_user, session_user],))
    print("PASS 12-way v2 replay, 12-way distinct v2 commits (evidence, schedule, XP) and 8-way adaptive CAS (two waves)")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow-test-database", action="store_true", required=True)
    parser.parse_args()
    uri = os.environ.get("DATABASE_URL", "")
    parsed = urlparse(uri)
    if parsed.hostname not in ("localhost", "127.0.0.1", "::1") or parsed.path not in ("/voidfill_ci", "/voidfill_test"):
        raise RuntimeError("Use only a loopback voidfill_ci or voidfill_test database")
    manifest = json.loads((ROOT / "supabase/migration-manifest.json").read_text())
    files = ["supabase/tests/platform_fixture.sql", manifest["baseline"], *manifest["historical"], *manifest["release"]]
    with psycopg.connect(uri, autocommit=True) as db:
        if db.execute("select to_regclass('public.profiles')").fetchone()[0]:
            raise RuntimeError("Database must be empty; create a new disposable test database")
        for file in files:
            sql = (ROOT / file).read_text(encoding="utf8")
            if file.endswith("20261101_cloud_runtime.sql"):
                # Standard PostgreSQL CI lacks Supabase's pg_cron platform extension.
                # Only the scheduling section is excluded; production SQL is intact.
                sql = sql.split("create extension if not exists pg_cron;")[0] + "commit;"
            db.execute(sql)
            print("PASS", file)
        # Additive current release migrations must be repeatable without data loss.
        for file in manifest["release"]:
            db.execute((ROOT / file).read_text(encoding="utf8"))
        db.execute((ROOT / "supabase/tests/atomic_grading.sql").read_text())
        db.execute((ROOT / "supabase/tests/resource_progress_scope.sql").read_text(encoding="utf8"))
        if (ROOT / "supabase/tests/practical_learning.sql").exists():
            db.execute((ROOT / "supabase/tests/practical_learning.sql").read_text())
        db.execute((ROOT / "supabase/tests/practical_run_results.sql").read_text())
        db.execute((ROOT / "supabase/tests/operation_limits.sql").read_text())
        db.execute((ROOT / "supabase/tests/account_requests.sql").read_text())
        db.execute((ROOT / "supabase/tests/subscriptions.sql").read_text())
        db.execute((ROOT / "supabase/tests/sage_agent.sql").read_text(encoding="utf8"))
        db.execute((ROOT / "supabase/tests/chat_conversation_type.sql").read_text(encoding="utf8"))
        print("PASS chat conversation classification and existing mentor and clear flows")
        db.execute((ROOT / "supabase/tests/sage_chat_privacy.sql").read_text(encoding="utf8"))
        print("PASS Sage chat privacy, provenance, moderation and human mentor messaging")
        db.execute((ROOT / "supabase/tests/legal_preferences.sql").read_text(encoding="utf8"))
        db.execute((ROOT / "supabase/tests/learning_engine_v2.sql").read_text(encoding="utf8"))
        skill = str(db.execute("select id from public.skills order by name limit 1").fetchone()[0])
        learners = [str(uuid4()), str(uuid4())]
        for learner in learners:
            db.execute("insert into auth.users(id) values(%s)", (learner,))
    # A reply holds the ownership check until its own transaction finishes.
    with psycopg.connect(uri, autocommit=True) as db:
        ai_chat = db.execute(
            "insert into public.chat_conversations(user_id,is_ai) values(%s,true) returning id",
            (learners[0],),
        ).fetchone()[0]
        try:
            with psycopg.connect(uri) as writer:
                writer.execute("set local role service_role")
                writer.execute("select public.vf_save_ai_chat_message(%s,%s,'Synthetic locked reply')", (ai_chat, learners[0]))
                try:
                    with db.transaction():
                        db.execute("set local lock_timeout = '500ms'")
                        db.execute("update public.chat_conversations set user_id=%s where id=%s", (learners[1], ai_chat))
                except psycopg.errors.LockNotAvailable:
                    pass
                else:
                    raise AssertionError("Conversation ownership changed before the AI reply committed")
        finally:
            db.execute("delete from public.chat_conversations where id=%s", (ai_chat,))
        print("PASS concurrent Sage reply holds conversation ownership until commit")

    shared_id = str(uuid4())

    def submit(user, submission):
        grade = {"assessmentId": submission, "metadata": {"purpose": "practice", "difficulty": 2},
                 "correct": 1, "total": 1, "score": 100, "review": [],
                 "skills": [{"skill_id": skill, "skill_name": "Synthetic", "correct": 1, "total": 1, "score": 100}]}
        with psycopg.connect(uri, autocommit=True) as connection:
            # Different physical connections exercise advisory locks/transaction visibility.
            return connection.execute("select public.vf_commit_assessment(%s,%s,%s,%s)",
                                      (submission, user, Jsonb(grade), Jsonb({"q": 0}))).fetchone()[0]

    with ThreadPoolExecutor(max_workers=12) as pool:
        replay = list(pool.map(lambda _: submit(learners[0], shared_id), range(12)))
        distinct = list(pool.map(lambda _: submit(learners[1], str(uuid4())), range(12)))
    assert all(result == replay[0] for result in replay), "Concurrent replay returned differing awards"
    with psycopg.connect(uri, autocommit=True) as db:
        for user, count in zip(learners, (1, 12)):
            assert db.execute("select count(*) from public.practice_attempts where user_id=%s", (user,)).fetchone()[0] == count
            assert db.execute("select xp from public.user_stats where user_id=%s", (user,)).fetchone()[0] == count * 33
            assert db.execute("select count(*) from public.vf_submission_ledger where user_id=%s and status='completed'", (user,)).fetchone()[0] == count
    assert sorted(result["xp_total"] for result in distinct) == [33*n for n in range(1, 13)], "Concurrent distinct submissions lost progress"
    check_learning_engine_v2_concurrency(uri, skill)
    def consume(user, operation="resume"):
        with psycopg.connect(uri, autocommit=True) as connection:
            return connection.execute("select public.vf_consume_operation_budget(%s,%s)", (user, operation)).fetchone()[0]
    # Avoid straddling the intentionally fixed five-minute quota boundary.
    if time.time() % 300 > 298:
        time.sleep(302 - time.time() % 300)
    with ThreadPoolExecutor(max_workers=8) as pool:
        quota = list(pool.map(lambda _: consume(learners[0]), range(8)))
    assert sum(result["allowed"] for result in quota) == 3, "Concurrent resume requests bypassed quota"
    assert consume(learners[1])["allowed"], "One learner exhausted another learner budget"
    with ThreadPoolExecutor(max_workers=24) as pool:
        practical_quota = list(pool.map(lambda _: consume(learners[0], "practical"), range(24)))
    assert sum(result["allowed"] for result in practical_quota) == 20, "Concurrent practical requests bypassed quota"
    assert consume(learners[1], "practical")["allowed"], "Practical writes exhausted another learner budget"

    def subscribe_claim(_attempt):
        with psycopg.connect(uri, autocommit=True) as connection:
            return connection.execute("select public.vf_reserve_billing_checkout(%s,'test','monthly',%s)",
                                      (learners[0], str(uuid4()))).fetchone()[0]

    def sage_request(_attempt):
        with psycopg.connect(uri, autocommit=True) as connection:
            return connection.execute("select public.vf_consume_sage_budget(%s,10)", (learners[0],)).fetchone()[0]

    with ThreadPoolExecutor(max_workers=12) as pool:
        assert sum(pool.map(subscribe_claim, range(12))) == 1, "Concurrent checkout created multiple claims"
        assert sum(pool.map(sage_request, range(12))) == 10, "Concurrent Sage requests bypassed quota"

    # Real independent transactions: reassignment waits for the evidence-owner
    # lock held by a review, then revokes access instead of racing its check.
    mentors = [str(uuid4()), str(uuid4())]
    with psycopg.connect(uri, autocommit=True) as db:
        for mentor in mentors:
            db.execute("insert into auth.users(id) values(%s)", (mentor,))
            db.execute("insert into public.admin_users(id,admin_role,display_name) values(%s,'mentor','Synthetic reviewer')", (mentor,))
        db.execute("insert into public.mentor_assignments(mentor_id,user_id,assigned_at) values(%s,%s,now()-interval '1 day')", (mentors[0], learners[0]))
        stored_role = str(db.execute("select id from public.roles where name='Frontend Developer'").fetchone()[0])
        brief = {"version": "synthetic", "role_id": stored_role, "role_name": "Frontend Developer", "role_key": "frontend",
                 "level": "foundation", "title": "Synthetic activity", "instructions": "Use fictional data", "deliverable": "A checked example",
                 "rubric": ["Explain choices", "Check the result"], "note": "Not a qualification"}
        payload = {"role_id": stored_role, "level": "foundation", "expected_version": 0, "brief": brief,
                   "content": "Synthetic evidence documenting choices, checks and limitations against two examples.", "links": []}
        project = db.execute("select public.vf_practical_mutate(%s,'save',%s)", (learners[0], Jsonb(payload))).fetchone()[0]["project"]
        share = {"project_id": project["id"], "expected_version": 1, "mentor_id": mentors[0], "request_id": str(uuid4()), "consent": True}
        submission = db.execute("select public.vf_practical_mutate(%s,'submit',%s)", (learners[0], Jsonb(share))).fetchone()[0]["submission"]
    review = {"submission_id": submission["id"], "verdict": "ready", "feedback": "Synthetic review with both criteria demonstrated.",
              "criteria": [{"criterion": i, "judgement": "demonstrated", "comment": ""} for i in range(2)]}

    def reassign():
        with psycopg.connect(uri, autocommit=True, application_name="vf_assignment_race_test") as db:
            db.execute("insert into public.mentor_assignments(mentor_id,user_id) values(%s,%s)", (mentors[1], learners[0]))

    with ThreadPoolExecutor(max_workers=1) as pool:
        transaction = psycopg.connect(uri)
        try:
            transaction.execute("select public.vf_practical_mutate(%s,'review',%s)", (mentors[0], Jsonb(review)))
            reassignment = pool.submit(reassign)
            deadline = time.monotonic() + 3
            blocked = False
            while time.monotonic() < deadline and not reassignment.done():
                with psycopg.connect(uri, autocommit=True) as observer:
                    blocked = observer.execute("select exists(select 1 from pg_stat_activity where application_name='vf_assignment_race_test' and wait_event_type='Lock')").fetchone()[0]
                if blocked:
                    break
                time.sleep(.02)
            assert blocked, "Assignment changes did not serialize with the active review"
            transaction.commit()
            reassignment.result(timeout=5)
        finally:
            transaction.rollback()
            transaction.close()
    with psycopg.connect(uri, autocommit=True) as db:
        assert db.execute("select xp from public.user_stats where user_id=%s", (learners[0],)).fetchone()[0] == 33, "Practical review changed XP"
        db.execute("select set_config('request.jwt.claim.sub',%s,false)", (mentors[1],))
        db.execute("set role authenticated")
        assert db.execute("select count(*) from public.practical_submissions where id=%s", (submission["id"],)).fetchone()[0] == 0, "New mentor inherited earlier consent"
    # Sage agent: committed synthetic data, independent connections, cleaned up at the end.
    agent_users = [str(uuid4()) for _ in range(3)]
    budget_user, plan_user, outbox_user = (str(uuid4()) for _ in range(3))
    all_agent_users = [*agent_users, budget_user, plan_user, outbox_user]
    with psycopg.connect(uri, autocommit=True) as db:
        db.execute("delete from public.agent_jobs")
        db.execute("update public.agent_runtime_config set enabled=true, llm_enabled=true, user_daily_call_limit=5")
        for user in all_agent_users:
            db.execute("insert into auth.users(id) values(%s)", (user,))
            db.execute("insert into public.agent_profiles(user_id) values(%s)", (user,))
        for user in agent_users:
            for n in range(4):
                assert db.execute("select public.vf_agent_enqueue(%s::uuid,'replan',%s,'{}'::jsonb,0)",
                                  (user, f"claim:{user}:{n}")).fetchone()[0]
        for n in range(4):
            assert db.execute("select public.vf_agent_enqueue(null::uuid,'daily_check',%s,'{}'::jsonb,0)",
                              (f"claim:userless:{uuid4()}:{n}",)).fetchone()[0]

    def claim(worker):
        with psycopg.connect(uri, autocommit=True) as connection:
            return connection.execute("select id, user_id from public.vf_agent_claim_jobs(%s,5,60)", (f"w{worker}",)).fetchall()

    def running_per_user(db):
        return {str(user): count for user, count in db.execute(
            "select user_id, count(*) from public.agent_jobs where status='running' and user_id is not null group by user_id")}

    with ThreadPoolExecutor(max_workers=8) as pool:
        first_wave = [row for rows in pool.map(claim, range(8)) for row in rows]
    claimed_ids = [row[0] for row in first_wave]
    assert len(claimed_ids) == len(set(claimed_ids)), "A job was claimed by two workers"
    assert len([row for row in first_wave if row[1] is not None]) <= len(agent_users), "A learner had several jobs claimed at once"
    with psycopg.connect(uri, autocommit=True) as db:
        running = running_per_user(db)
        assert running and all(count == 1 for count in running.values()), "A learner has more than one running job"
        assert db.execute("select count(*) from public.agent_jobs where status='running'").fetchone()[0] == len(claimed_ids)
    with ThreadPoolExecutor(max_workers=8) as pool:
        second_wave = [row for rows in pool.map(claim, range(8, 16)) for row in rows]
    second_ids = [row[0] for row in second_wave]
    assert not set(second_ids) & set(claimed_ids) and len(second_ids) == len(set(second_ids)), "Second wave reclaimed running jobs"
    assert all(row[1] is None for row in second_wave), "Busy learner received a second concurrent job"
    with psycopg.connect(uri, autocommit=True) as db:
        assert all(count == 1 for count in running_per_user(db).values()), "Second wave broke per-learner exclusivity"
        assert db.execute("select count(*) from public.agent_jobs where user_id is null and status='running'").fetchone()[0] == 4, "User-less jobs were not all claimed"
        db.execute("delete from public.agent_jobs")

    def reserve(_attempt):
        with psycopg.connect(uri, autocommit=True) as connection:
            return connection.execute("select public.vf_agent_reserve_budget(%s,100,10)", (budget_user,)).fetchone()[0]

    with psycopg.connect(uri, autocommit=True) as db:
        db.execute("delete from public.agent_usage_daily")
        db.execute("delete from public.agent_usage_global")
    with ThreadPoolExecutor(max_workers=12) as pool:
        reservations = list(pool.map(reserve, range(12)))
    assert sum(result["allowed"] for result in reservations) == 5, "Concurrent reservations bypassed the learner call limit"
    assert {result["reason"] for result in reservations if not result["allowed"]} == {"user_budget"}
    with psycopg.connect(uri, autocommit=True) as db:
        assert db.execute("select calls, budget_tokens, budget_cost_micros from public.agent_usage_global").fetchall() == [(5, 500, 50)], "Global counters were not refunded exactly"
        assert db.execute("select calls, budget_tokens from public.agent_usage_daily where user_id=%s", (budget_user,)).fetchall() == [(5, 500)]

    def replace(args):
        attempt, expected = args
        task = {"key": f"c{attempt}", "kind": "learn", "skill_name": "Synthetic", "title": "Concurrent", "scheduled_date": "2030-01-10",
                "minutes": 20, "reason": "Synthetic"}
        with psycopg.connect(uri, autocommit=True) as connection:
            return connection.execute(
                "select public.vf_agent_replace_plan(%s::uuid,%s::integer,date '2030-01-10',7,'{}'::jsonb,'Concurrent','system',%s::jsonb,'{}'::uuid[],'{}'::uuid[],null)",
                (plan_user, expected, Jsonb([task]))).fetchone()[0]

    for expected in (0, 1):
        with ThreadPoolExecutor(max_workers=6) as pool:
            outcomes = list(pool.map(replace, [(n, expected) for n in range(6)]))
        assert sum(outcome["ok"] for outcome in outcomes) == 1, "Concurrent plan replacement did not elect exactly one winner"
        assert {outcome["reason"] for outcome in outcomes if not outcome["ok"]} == {"conflict"}
        with psycopg.connect(uri, autocommit=True) as db:
            assert db.execute("select count(*) from public.agent_plans where user_id=%s and status='active'", (plan_user,)).fetchone()[0] == 1
            assert db.execute("select max(version), count(*) from public.agent_plans where user_id=%s", (plan_user,)).fetchone() == (expected + 1, expected + 1)

    # Outbox: each committed transaction (however many rows it writes) yields one job; a new transaction yields another.
    skills = []
    with psycopg.connect(uri, autocommit=True) as db:
        skills = [row[0] for row in db.execute("select id from public.skills order by name limit 3").fetchall()]
        db.execute("delete from public.agent_jobs")
    for score in (20, 60):
        with psycopg.connect(uri) as transaction:
            for skill_id in skills:
                transaction.execute("insert into public.user_skill_scores(user_id,skill_id,score,updated_at) values(%s,%s,%s,now()) "
                                    "on conflict(user_id,skill_id) do update set score=excluded.score", (outbox_user, skill_id, score))
            transaction.execute("update public.user_skill_scores set score=score+1 where user_id=%s", (outbox_user,))
        with psycopg.connect(uri, autocommit=True) as db:
            expected_jobs = 1 if score == 20 else 2
            assert db.execute("select count(*) from public.agent_jobs where user_id=%s and kind='evidence_changed'", (outbox_user,)).fetchone()[0] == expected_jobs, "Outbox did not enqueue one job per committed transaction"

    with psycopg.connect(uri, autocommit=True) as db:
        db.execute("delete from public.agent_jobs")
        db.execute("delete from public.agent_usage_daily")
        db.execute("delete from public.agent_usage_global")
        db.execute("update public.agent_runtime_config set enabled=false, llm_enabled=false, user_daily_call_limit=40")
        db.execute("delete from auth.users where id = any(%s::uuid[])", (all_agent_users,))
        assert db.execute("select count(*) from public.agent_profiles").fetchone()[0] == 0, "Agent fixtures were not cleaned up"

    print("PASS 12-way replay, 12-way distinct assessments, exact XP totals, RLS and atomic failure recovery")
    print("PASS 8-way agent job claim: no duplicate claims, at most one running job per learner (two waves), user-less jobs unaffected")
    print("PASS 12-way agent budget reservation: exactly 5 allowed, global counters refunded exactly")
    print("PASS 6-way agent plan replacement (twice): exactly one winner, one active plan, others conflict")
    print("PASS agent evidence outbox: one job per committed transaction")
    print("PASS 8-way resume quota: exactly 3 allowed, other learner unaffected")
    print("PASS 24-way practical quota: exactly 20 allowed, other learner unaffected")
    print("PASS concurrent practical review/reassignment serialization and assignment-specific consent")


if __name__ == "__main__":
    main()
