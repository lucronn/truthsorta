import json
import sqlite3
from types import SimpleNamespace

import httpx
import pytest

from app.warm_runner import Config, Runner, launch_config, progress, read_state, runner_lock


class FakeAPI:
    def __init__(self):
        self.calls = []
        self.saved = {}
        self.feeds = {None: {"posts": [{"id": "300", "account": {"acct": "realDonaldTrump"}}], "next_cursor": None}}
        self.threads = {}
        self.now = 1000000

    def handle(self, request):
        body = json.loads(request.content) if request.content else {}
        path = request.url.path
        self.calls.append((path, body))
        if path == "/health":
            data = {"ok": True, "acct": "realDonaldTrump", "reviews": {"configured": True, "background_processing": True}}
        elif path == "/feed":
            assert int(request.url.params["limit"]) <= 20
            data = self.feeds[request.url.params.get("max_id")]
        elif path.endswith("/review-candidates"):
            pid = path.split("/")[2]
            data = self.threads.get(pid, {"post_id": pid, "comments": [], "comments_fetched": 0,
                                          "comments_coverage": {"complete": True}})
        elif path in {"/reviews/lookup", "/reviews/batch"}:
            ids = body["item_ids"]
            if path == "/reviews/batch":
                for key in ids:
                    if self.saved.get(key, {}).get("status") != "done":
                        self.saved[key] = {"status": "pending"}
            data = {"items": {key: self.saved.get(key, {"status": "error", "error_code": "cached_review_missing"}) for key in ids}}
        else:
            raise AssertionError(path)
        if isinstance(data, httpx.Response):
            return data
        return httpx.Response(200, json=data)

    def runner(self, tmp_path, **kwargs):
        config = Config(state_dir=tmp_path / "runner", **kwargs)
        client = httpx.Client(base_url=config.api, transport=httpx.MockTransport(self.handle))
        return Runner(config, client, now=lambda: self.now)

    def submissions(self):
        return [body["item_ids"] for path, body in self.calls if path == "/reviews/batch"]


def test_done_reviews_never_submitted_and_restart_recovers_pending(tmp_path):
    api = FakeAPI()
    api.saved["300"] = {"status": "done", "result": {"preserve": "original"}}
    api.threads["300"] = {"post_id": "300", "comments": [{"id": "301"}], "comments_fetched": 2,
                          "comments_skipped": 1, "comments_coverage": {"complete": True}}
    runner = api.runner(tmp_path)
    runner.cycle()
    assert api.submissions() == [["301"]]
    assert runner.state["items"]["300"]["status"] == "done"
    assert runner.state["posts"]["300"]["skipped"] == 1
    # Simulate crash after server acceptance but before local submission checkpoint.
    runner.state["items"]["301"].update(status="new", due=0)
    runner.checkpoint()
    restarted = api.runner(tmp_path)
    restarted.cycle()
    assert api.submissions() == [["301"]]
    api.saved["301"] = {"status": "done"}
    api.now += 11
    restarted.cycle()
    assert restarted.state["items"]["301"]["status"] == "done"
    assert api.saved["300"]["result"] == {"preserve": "original"}


def test_batch_backpressure_and_first_100_candidate_bound(tmp_path):
    api = FakeAPI()
    api.threads["300"] = {"post_id": "300", "comments": [{"id": str(i)} for i in range(400, 520)],
                          "comments_fetched": 100, "comments_coverage": {"complete": False, "stop_reason": "comment_limit"}}
    runner = api.runner(tmp_path, max_pending=8)
    runner.cycle()
    assert len(api.submissions()[0]) == 8
    assert len(runner.state["items"]) == 101
    assert runner.state["posts"]["300"]["sample_complete"]
    api.now += 11
    runner.cycle()
    assert len(api.submissions()) == 1
    for key in api.submissions()[0]:
        api.saved[key] = {"status": "done"}
    api.now += 11
    runner.cycle()
    assert len(api.submissions()) == 2
    assert len(api.submissions()[1]) == 8
    assert all(len(body["item_ids"]) <= 100 for path, body in api.calls if path.startswith("/reviews/"))


def test_partial_threads_back_off_but_accept_observed_comments(tmp_path):
    api = FakeAPI()
    api.threads["300"] = {"post_id": "300", "comments": [{"id": "301"}], "comments_fetched": 7,
                          "comments_coverage": {"complete": False, "stop_reason": "upstream_error", "error_code": "truth_failed"}}
    runner = api.runner(tmp_path)
    runner.cycle()
    post = runner.state["posts"]["300"]
    assert not post["sample_complete"] and post["due"] == api.now + 300
    assert "301" in api.submissions()[0]
    runner.cycle()
    assert sum(path.endswith("/review-candidates") for path, _ in api.calls) == 1


def test_seeded_old_window_does_not_prevent_newer_history_discovery(tmp_path):
    api = FakeAPI()
    api.feeds = {None: {"posts": [{"id": "300", "account": {"acct": "realDonaldTrump"}}], "next_cursor": "300"},
                 "300": {"posts": [{"id": "200", "account": {"acct": "realDonaldTrump"}}], "next_cursor": "200"}}
    runner = api.runner(tmp_path, posts=2)
    runner.add_post("1")
    runner.add_post("2")
    runner.discover_feed()
    assert not runner.state["history_done"]
    runner.discover_feed()
    assert runner.window() == ["300", "200"]
    assert runner.state["history_done"]


def test_repeated_cursor_ends_history_without_looping(tmp_path):
    api = FakeAPI()
    api.feeds[None]["next_cursor"] = "300"
    api.feeds["300"] = {"posts": [], "next_cursor": "300"}
    runner = api.runner(tmp_path)
    runner.discover_feed()
    runner.discover_feed()
    runner.discover_feed()
    assert len(api.calls) == 2
    assert runner.state["history_done"]


def test_quota_waits_per_item_without_pausing_discovery(tmp_path):
    api = FakeAPI()
    api.saved["300"] = {"status": "error", "error_code": "review_quota_exhausted", "retry_after_seconds": 3600}
    runner = api.runner(tmp_path)
    runner.add_post("300")
    runner.cycle()
    assert not api.submissions()
    assert any(path == "/feed" for path, _ in api.calls)
    assert runner.state["pause_until"] == 0
    assert runner.state["items"]["300"]["due"] == api.now + 3600
    api.now += 3601
    api.saved["300"]["retry_after_seconds"] = 1
    runner.cycle()
    assert api.submissions() == [["300"]]


def test_deferred_items_release_slots_and_resume_from_lookup(tmp_path):
    api = FakeAPI()
    runner = api.runner(tmp_path, max_pending=1)
    runner.add_post("299")
    api.saved["299"] = {"status": "pending", "phase": "quota_wait", "retry_after_seconds": 86000}
    runner.state["pause_until"] = api.now + 86000
    runner.state["api_due"] = api.now - 1
    runner.checkpoint()
    runner = api.runner(tmp_path, max_pending=1)
    runner.cycle()
    assert runner.state["pause_until"] == 0
    assert runner.state["items"]["299"]["status"] == "deferred"
    assert runner.state["items"]["299"]["due"] == api.now + 60
    assert api.submissions() == [["300"]]
    api.saved["299"] = {"status": "done"}
    api.now += 61
    runner.reviews()
    assert runner.state["items"]["299"]["status"] == "done"
    assert api.submissions() == [["300"]]


def test_legacy_blocked_quota_reconciles_saved_result_without_resubmission(tmp_path):
    api = FakeAPI()
    runner = api.runner(tmp_path)
    runner.add_post("300")
    runner.state["items"]["300"].update(status="blocked", error="review_quota_exhausted", attempts=3, due=api.now + 86000)
    runner.checkpoint()
    api.saved["300"] = {"status": "done"}
    restarted = api.runner(tmp_path)
    restarted.reviews()
    assert restarted.state["items"]["300"]["status"] == "done"
    assert not api.submissions()


def test_retries_stop_after_three_submission_cycles(tmp_path):
    api = FakeAPI()
    runner = api.runner(tmp_path)
    runner.add_post("300")
    for attempt in range(3):
        runner.reviews()
        assert len(api.submissions()) == attempt + 1
        api.now += 11
        api.saved["300"] = {"status": "error", "error_code": "agent_failed", "retry_after_seconds": 1}
        runner.reviews()
        api.now += 4000
    runner.reviews()
    assert len(api.submissions()) == 3
    assert runner.state["items"]["300"]["status"] == "blocked"


@pytest.mark.parametrize("code", ["review_content_changed", "review_item_unknown", "agent_refused"])
def test_nonretryable_states_remain_blocked(tmp_path, code):
    api = FakeAPI()
    api.saved["300"] = {"status": "error", "error_code": code}
    runner = api.runner(tmp_path)
    runner.add_post("300")
    runner.cycle()
    api.now += 100000
    runner.cycle()
    assert not api.submissions()
    assert runner.state["items"]["300"]["status"] == "blocked"


def test_changed_completed_post_is_detected_without_forcing_regrade(tmp_path):
    api = FakeAPI()
    api.saved["300"] = {"status": "done"}
    runner = api.runner(tmp_path)
    runner.cycle()
    assert runner.state["items"]["300"]["status"] == "done"
    api.saved["300"] = {"status": "error", "error_code": "review_content_changed"}
    api.now += 301
    runner.cycle()
    assert runner.state["items"]["300"]["status"] == "blocked"
    assert not api.submissions()


def test_api_failure_backoff_and_secret_safe_output(tmp_path):
    api = FakeAPI()
    api.feeds[None] = httpx.Response(503, json={"detail": {"code": "truth_failed", "message": "secret-token"}})
    runner = api.runner(tmp_path)
    runner.cycle()
    runner.cycle()
    assert sum(path == "/feed" for path, _ in api.calls) == 1
    assert "secret-token" not in (runner.config.state_dir / "state.json").read_text()
    assert progress(runner.config, runner.state)["feed_error"] == "truth_failed"


def test_lookup_outage_never_falls_through_to_submission(tmp_path):
    api = FakeAPI()
    runner = api.runner(tmp_path)
    runner.add_post("300")
    runner.client = httpx.Client(base_url=runner.config.api, transport=httpx.MockTransport(
        lambda request: httpx.Response(200, json={"ok": True, "acct": "realDonaldTrump", "reviews": {"configured": True, "background_processing": True}})
        if request.url.path == "/health" else httpx.Response(503)))
    runner.cycle()
    assert runner.state["api_due"] > api.now
    assert runner.state["items"]["300"]["attempts"] == 0


def test_submission_uses_clock_after_network_lookup(tmp_path):
    api = FakeAPI()
    runner = api.runner(tmp_path)
    runner.add_post("300")

    def ticking_clock():
        api.now += 0.01
        return api.now

    runner.now = ticking_clock
    runner.reviews()
    assert api.submissions() == [["300"]]


def test_checkpoint_target_guard_permissions_and_single_instance(tmp_path):
    api = FakeAPI()
    runner = api.runner(tmp_path)
    with runner_lock(runner.config):
        with pytest.raises(RuntimeError, match="already owns"):
            with runner_lock(runner.config):
                pass
        runner.checkpoint()
    assert (runner.config.state_dir / "state.json").stat().st_mode & 0o777 == 0o600
    assert runner.config.state_dir.stat().st_mode & 0o777 == 0o700
    with pytest.raises(RuntimeError, match="different API"):
        read_state(Config(api="https://example.test", state_dir=runner.config.state_dir))
    assert not list(runner.config.state_dir.glob(".state-*"))


def test_readonly_bootstrap_excludes_comments_and_other_authors(tmp_path):
    api = FakeAPI()
    runner = api.runner(tmp_path, posts=1)
    path = tmp_path / "source.sqlite3"
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE observed_items (item_id TEXT,input_json TEXT)")
        for pid, kind, author in [("300", "post", "realDonaldTrump"), ("400", "post", "someone"), ("500", "comment", "realDonaldTrump")]:
            db.execute("INSERT INTO observed_items VALUES (?,?)", (pid, json.dumps({"item_type": kind, "context": f"Author: @{author}. "})))
    before = path.read_bytes()
    runner.seed_local(path)
    assert runner.window() == ["300"]
    assert path.read_bytes() == before


@pytest.mark.parametrize("url", ["http://example.test", "https://user:secret@example.test", "https://example.test/?key=secret", "https://example.test/path"])
def test_unsafe_target_rejected_without_echoing_secrets(url):
    with pytest.raises(ValueError) as caught:
        Config(api=url)
    assert "secret" not in str(caught.value)


def test_launch_agent_uses_zsh_and_contains_no_environment_credentials(tmp_path):
    config = Config(state_dir=tmp_path)
    plist = launch_config(config)
    assert plist["ProgramArguments"][:2] == ["/bin/zsh", str(__import__("app.warm_runner", fromlist=["ROOT"]).ROOT / "scripts" / "warm-reviews.zsh")]
    assert "EnvironmentVariables" not in plist
    assert plist["KeepAlive"] and plist["RunAtLoad"]
    assert plist["Umask"] == 0o077


def test_launch_agent_start_is_idempotent_and_stop_removes_login_registration(tmp_path, monkeypatch):
    import app.warm_runner as module
    monkeypatch.setattr(module.sys, "platform", "darwin")
    monkeypatch.setattr(module.Path, "home", lambda: tmp_path)
    active = False
    calls = []

    def launch(*args):
        nonlocal active
        calls.append(args[0])
        if args[0] == "print":
            return SimpleNamespace(returncode=0 if active else 1)
        active = args[0] == "bootstrap"
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(module, "launchctl", launch)
    config = Config(state_dir=tmp_path / "state")
    assert module.service(config, "start") == "started"
    assert module.service(config, "start") == "already_running"
    assert calls.count("bootstrap") == 1
    with pytest.raises(RuntimeError, match="different options"):
        module.service(Config(state_dir=config.state_dir, posts=20), "start")
    assert module.service(config, "stop") == "stopped"
    assert not list((tmp_path / "Library" / "LaunchAgents").glob("*.plist"))


def test_restart_tolerates_launchd_registration_teardown(tmp_path, monkeypatch):
    import app.warm_runner as module
    monkeypatch.setattr(module.sys, "platform", "darwin")
    monkeypatch.setattr(module.Path, "home", lambda: tmp_path)
    monkeypatch.setattr(module.time, "sleep", lambda _: None)
    responses = iter([0, 0, 1, 5, 0])  # loaded, bootout, gone, transient bootstrap, success
    monkeypatch.setattr(module, "launchctl", lambda *args: SimpleNamespace(returncode=next(responses)))
    assert module.service(Config(state_dir=tmp_path / "state"), "restart") == "started"
