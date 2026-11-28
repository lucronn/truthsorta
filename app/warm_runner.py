"""Prewarm saved reviews through the existing API; never call providers directly."""
from __future__ import annotations

import argparse
from collections import Counter
from contextlib import contextmanager
from dataclasses import dataclass
import fcntl
import json
import os
from pathlib import Path
import plistlib
import re
import signal
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import urlsplit

import httpx

from .review_quota import QUOTA_CODES as QUOTA

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_STATE = ROOT / "data" / "warm-runner"
LABEL = "local.truthsorta.warm-reviews"
RETRYABLE = QUOTA | {"agent_failed", "agent_timeout", "agent_invalid_response",
                      "deadline_exceeded", "evidence_unavailable", "review_failed"}


def status_id(value):
    return isinstance(value, str) and bool(re.fullmatch(r"[0-9]{1,30}", value))


def safe_code(value):
    # Never put provider messages, response bodies or credentials in progress logs.
    from .errors import MESSAGES
    return value if isinstance(value, str) and value in MESSAGES else "api_error"


@dataclass(frozen=True)
class Config:
    api: str = "http://127.0.0.1:18787"
    state_dir: Path = DEFAULT_STATE
    posts: int = 100
    max_pending: int = 64

    def __post_init__(self):
        url = urlsplit(self.api)
        local = url.hostname in {"127.0.0.1", "localhost", "::1"}
        if (url.scheme not in {"http", "https"} or not url.hostname or url.username or url.password
                or url.query or url.fragment or url.path not in {"", "/"}
                or url.scheme == "http" and not local):
            raise ValueError("Use an HTTPS API origin or HTTP loopback origin, without credentials or a path.")
        if not 1 <= self.posts <= 1000 or not 1 <= self.max_pending <= 100:
            raise ValueError("Posts must be 1–1000 and max-pending must be 1–100.")
        object.__setattr__(self, "api", self.api.rstrip("/"))
        object.__setattr__(self, "state_dir", Path(self.state_dir).resolve())


def empty_state(config):
    return {"version": 1, "api": config.api, "posts": {}, "items": {},
            "feed_due": 0, "cursor": None, "history_done": False,
            "pause_until": 0, "api_due": 0, "heartbeat": 0}


def read_state(config):
    path = config.state_dir / "state.json"
    if not path.exists():
        return empty_state(config)
    try:
        state = json.loads(path.read_text())
        if state["version"] != 1 or state["api"] != config.api:
            raise ValueError
        if not isinstance(state["posts"], dict) or not isinstance(state["items"], dict):
            raise ValueError
        return state
    except (ValueError, KeyError, TypeError):
        raise RuntimeError("Checkpoint is invalid or belongs to a different API; use a separate --state-dir.") from None


def save_state(config, state):
    config.state_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    config.state_dir.chmod(0o700)
    fd, name = tempfile.mkstemp(prefix=".state-", dir=config.state_dir)
    try:
        with os.fdopen(fd, "w") as stream:
            json.dump(state, stream, separators=(",", ":"))
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, config.state_dir / "state.json")
    finally:
        if os.path.exists(name):
            os.unlink(name)


@contextmanager
def runner_lock(config):
    config.state_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (config.state_dir / "runner.lock").open("a") as stream:
        os.chmod(stream.name, 0o600)
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("A runner already owns this checkpoint.") from None
        try:
            yield
        finally:
            fcntl.flock(stream, fcntl.LOCK_UN)


class APIError(Exception):
    def __init__(self, code="api_unavailable", retry=60):
        self.code, self.retry = code, max(10, min(float(retry), 86400))


class Runner:
    def __init__(self, config, client, *, now=time.time):
        self.config, self.client, self.now = config, client, now
        self.state = read_state(config)
        # Previous versions paused every item after one provider hit its quota.
        # Transport backoff lives separately in api_due and remains intact.
        self.state["pause_until"] = 0
        for item in self.state["items"].values():
            if item.get("error") in QUOTA and item["status"] != "done":
                # Reconcile old terminal waits through a read-only lookup first.
                item.update(status="new", due=0, attempts=0, error=None)

    def checkpoint(self):
        self.state["heartbeat"] = self.now()
        self.state["window"] = self.config.posts
        self.state["max_pending"] = self.config.max_pending
        save_state(self.config, self.state)

    def request(self, method, path, **kwargs):
        try:
            response = self.client.request(method, path, **kwargs)
            if response.is_error or response.is_redirect:
                # Whitelist codes only. No raw exception/response content.
                try:
                    error = response.json().get("detail", {})
                    code = safe_code(error.get("code")) if isinstance(error, dict) else "api_error"
                    retry = float(response.headers.get("retry-after", 60))
                except (ValueError, TypeError, AttributeError):
                    code, retry = "api_error", 60
                raise APIError(code, retry)
            data = response.json()
            if not isinstance(data, dict):
                raise ValueError
            return data
        except (httpx.HTTPError, ValueError):
            raise APIError() from None

    def remember(self, item_id, parent, kind):
        if not status_id(item_id):
            return
        item = self.state["items"].setdefault(item_id, {"post": parent, "kind": kind,
            "status": "new", "attempts": 0, "due": 0})
        if item["status"] == "done":
            # Ingestion may have observed an edit. Lookup will either reuse the
            # saved result or report the changed input; never force a recheck.
            item.update(status="new", due=0)

    def add_post(self, item_id):
        if not status_id(item_id):
            return
        self.state["posts"].setdefault(item_id, {"due": 0, "failures": 0})
        self.remember(item_id, item_id, "post")

    def window(self):
        return sorted(self.state["posts"], key=int, reverse=True)[:self.config.posts]

    def prune(self):
        active = set(self.window())
        self.state["posts"] = {k: v for k, v in self.state["posts"].items() if k in active}
        # Continue monitoring accepted old jobs; successful API results are never removed.
        self.state["items"] = {k: v for k, v in self.state["items"].items()
                               if v["post"] in active or v["status"] in {"pending", "deferred"}}

    def seed_local(self, path):
        """Read-only post bootstrap; thread sampling still goes through the API."""
        if self.state.get("seeded") or not Path(path).is_file():
            return
        try:
            with sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True) as db:
                rows = db.execute("SELECT item_id,input_json FROM observed_items").fetchall()
            ids = []
            for item_id, raw in rows:
                body = json.loads(raw)
                if (body.get("item_type") == "post" and status_id(item_id)
                        and body.get("context", "").lower().startswith("author: @realdonaldtrump.")):
                    ids.append(item_id)
            for item_id in sorted(ids, key=int, reverse=True)[:self.config.posts]:
                self.add_post(item_id)
            self.state["seeded"] = True
            self.checkpoint()
        except (sqlite3.Error, ValueError):
            self.state["seed_error"] = "local_seed_unavailable"

    def discover_feed(self):
        now = self.now()
        latest = now >= self.state["feed_due"]
        if not latest and self.state["history_done"]:
            return
        if not latest and now < self.state.get("history_due", 0):
            return
        cursor = None if latest else self.state["cursor"]
        # Truth can cap pages at 20 despite a larger requested limit. Request
        # that size so /feed retains a cursor instead of mistaking it for EOF.
        params = {"limit": min(20, self.config.posts)}
        if cursor:
            params["max_id"] = cursor
        try:
            data = self.request("GET", "/feed", params=params)
            if data.get("account", "realDonaldTrump").lower() != "realdonaldtrump":
                raise APIError("wrong_account", 300)
            for post in data.get("posts", []):
                if post.get("account", {}).get("acct", "").lower() == "realdonaldtrump":
                    self.add_post(post.get("id"))
            next_id = data.get("next_cursor")
            valid = status_id(next_id) and (cursor is None or int(next_id) < int(cursor))
            if not latest or not self.state["cursor"]:
                self.state["cursor"] = next_id if valid else cursor
                window = self.window()
                self.state["history_done"] = not valid or (len(window) >= self.config.posts
                                                           and int(next_id) <= int(window[-1]))
            self.state.pop("feed_error", None)
            self.prune()
        except APIError as exc:
            self.state["feed_error"] = exc.code
            self.state["history_due"] = now + max(300, exc.retry)
        if latest:
            self.state["feed_due"] = now + 300
        self.checkpoint()

    def fetch_thread(self):
        now = self.now()
        due = [pid for pid in self.window() if self.state["posts"][pid]["due"] <= now]
        if not due:
            return
        pid = due[0]
        post = self.state["posts"][pid]
        try:
            data = self.request("GET", f"/posts/{pid}/review-candidates")
            if data.get("post_id") != pid:
                raise APIError("invalid_thread", 300)
            self.remember(pid, pid, "post")
            for comment in data.get("comments", [])[:100]:
                self.remember(comment.get("id"), pid, "comment")
            coverage = data.get("comments_coverage", {})
            count = min(100, max(0, int(data.get("comments_fetched", 0))))
            bounded = count == 100 and coverage.get("stop_reason") == "comment_limit"
            complete = bool(coverage.get("complete")) or bounded
            post.update(fetched=count, selected=min(100, len(data.get("comments", []))),
                        skipped=int(data.get("comments_skipped", 0)), sample_complete=complete,
                        last_fetch=now, error=None if complete else safe_code(coverage.get("error_code")))
            post["failures"] = 0 if complete else post["failures"] + 1
            post["due"] = now + (86400 if count == 100 and complete else 900 if complete
                                  else min(3600, 300 * 2 ** min(post["failures"] - 1, 4)))
        except (APIError, ValueError, TypeError) as exc:
            post["failures"] += 1
            post["error"] = exc.code if isinstance(exc, APIError) else "invalid_thread"
            post["due"] = now + min(3600, 300 * 2 ** min(post["failures"] - 1, 4))
        self.checkpoint()

    def apply_reviews(self, data, ids, *, submitted=False):
        now = self.now()
        for item_id in ids:
            item = self.state["items"][item_id]
            result = data.get("items", {}).get(item_id, {})
            status = result.get("status")
            delay = max(0, min(86400, int(result.get("retry_after_seconds") or 0)))
            if status == "done":
                item.update(status="done", error=None, due=0)
            elif status == "pending":
                deferred = result.get("phase") in {"quota_wait", "rate_wait", "openai_wait"}
                if deferred and item["status"] == "pending":
                    item["attempts"] = max(0, item["attempts"] - 1)
                item.update(status="deferred" if deferred else "pending", error=None,
                            due=now + max(10, min(60, delay) if deferred else delay))
                if submitted and not deferred:
                    item["attempts"] += 1
            elif status == "error":
                code = safe_code(result.get("error_code"))
                if code == "cached_review_missing":
                    item.update(status="ready", error=None, due=now)
                elif code not in RETRYABLE:
                    item.update(status="blocked", error=code, due=0)
                else:
                    elapsed = item.get("error") == code and item["due"] <= now and delay <= 1
                    if code in QUOTA:
                        # Quota failures are cooldowns, not exhausted processing attempts.
                        if item["status"] == "pending":
                            item["attempts"] = max(0, item["attempts"] - 1)
                        wait = max(60, delay)
                    else:
                        wait = max(delay, min(3600, 900 * 2 ** min(item["attempts"], 2)))
                    if item["attempts"] >= 3 and code not in QUOTA:
                        item.update(status="blocked", error=code, due=0)
                    else:
                        item.update(status="ready" if elapsed else "error", error=code,
                                    due=now if elapsed else now + wait)
            else:
                raise APIError("invalid_review_status")

    def reviews(self):
        now = self.now()
        due = [key for key, item in self.state["items"].items()
               if item["status"] not in {"done", "blocked"} and item["due"] <= now]
        for start in range(0, len(due), 100):
            ids = due[start:start + 100]
            data = self.request("POST", "/reviews/lookup", json={"item_ids": ids})
            self.apply_reviews(data, ids)
            self.checkpoint()
        now = self.now()  # Lookups assign due times after the cycle's first timestamp.
        pending = sum(v["status"] == "pending" for v in self.state["items"].values())
        ready = [key for key, v in self.state["items"].items() if v["status"] == "ready" and v["due"] <= now]
        ready.sort(key=lambda key: self.state["items"][key]["kind"] != "post")
        ids = ready[:max(0, self.config.max_pending - pending)]
        if ids:
            # Every ID was looked up this cycle; a crash here recovers through lookup.
            data = self.request("POST", "/reviews/batch", json={"item_ids": ids})
            self.apply_reviews(data, ids, submitted=True)
            self.checkpoint()

    def cycle(self):
        now = self.now()
        if now < self.state.get("api_due", 0):
            self.checkpoint()
            return
        try:
            health = self.request("GET", "/health")
            if (not health.get("ok") or health.get("acct", "").lower() != "realdonaldtrump"
                    or not health.get("reviews", {}).get("configured")
                    or not health["reviews"].get("background_processing")):
                raise APIError("reviews_not_ready", 300)
            self.state["api_error"] = None
            self.reviews()
            pending = sum(v["status"] == "pending" for v in self.state["items"].values())
            buffered = sum(v["status"] in {"new", "ready", "error"} for v in self.state["items"].values())
            if pending < self.config.max_pending and buffered < 200:
                self.discover_feed()
                self.fetch_thread()
                self.reviews()
        except APIError as exc:
            self.state["api_error"] = exc.code
            self.state["api_due"] = now + exc.retry
        self.prune()
        self.checkpoint()


def progress(config, state):
    counts = Counter(v["status"] for v in state["items"].values())
    posts = list(state["posts"].values())
    return {"api": config.api, "window": state.get("window", config.posts),
            "posts_discovered": len(posts), "threads_fetched": sum("last_fetch" in p for p in posts),
            "samples_complete": sum(bool(p.get("sample_complete")) for p in posts),
            "partial_or_failed_threads": sum(bool(p.get("error")) for p in posts),
            "comments_sampled": sum(p.get("fetched", 0) for p in posts),
            "routine_comments_skipped": sum(p.get("skipped", 0) for p in posts),
            "reviews": dict(counts), "pause_until": state["pause_until"],
            "pause_seconds_remaining": max(0, round(state["pause_until"] - time.time())),
            "review_errors": dict(Counter(v["error"] for v in state["items"].values() if v.get("error"))),
            "api_error": state.get("api_error"), "feed_error": state.get("feed_error"),
            "heartbeat_age_seconds": round(max(0, time.time() - state["heartbeat"])) if state["heartbeat"] else None,
            "next_feed_at": state["feed_due"]}


def launchctl(*args):
    return subprocess.run(["/bin/launchctl", *args], capture_output=True, text=True)


def launch_config(config):
    log = config.state_dir / "runner.log"
    return {"Label": LABEL, "ProgramArguments": ["/bin/zsh", str(ROOT / "scripts" / "warm-reviews.zsh"),
            "run", "--api", config.api, "--state-dir", str(config.state_dir),
            "--posts", str(config.posts), "--max-pending", str(config.max_pending)],
            "WorkingDirectory": str(ROOT), "RunAtLoad": True, "KeepAlive": True,
            "ThrottleInterval": 30, "Umask": 0o077,
            "StandardOutPath": str(log), "StandardErrorPath": str(log)}


def service(config, action):
    if sys.platform != "darwin":
        raise RuntimeError("Background controls require macOS; use run with your service manager elsewhere.")
    domain = f"gui/{os.getuid()}"
    target = f"{domain}/{LABEL}"
    plist = Path.home() / "Library" / "LaunchAgents" / f"{LABEL}.plist"
    loaded = launchctl("print", target).returncode == 0
    if action in {"stop", "restart"}:
        if loaded and launchctl("bootout", target).returncode:
            raise RuntimeError("Could not stop the runner launch agent.")
        deadline = time.monotonic() + 10
        while loaded and launchctl("print", target).returncode == 0:
            if time.monotonic() >= deadline:
                raise RuntimeError("Runner is still stopping; retry after its current API request finishes.")
            time.sleep(0.2)
        plist.unlink(missing_ok=True)
        loaded = False
    if action in {"start", "restart"}:
        if loaded:
            if not plist.exists() or plistlib.loads(plist.read_bytes()).get("ProgramArguments") != launch_config(config)["ProgramArguments"]:
                raise RuntimeError("Runner is active with different options; use restart with the intended options.")
            return "already_running"
        read_state(config)  # Refuse to retarget an existing checkpoint.
        config.state_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        config.state_dir.chmod(0o700)
        log = config.state_dir / "runner.log"
        log.touch(mode=0o600)
        log.chmod(0o600)
        plist.parent.mkdir(parents=True, exist_ok=True)
        plist.write_bytes(plistlib.dumps(launch_config(config)))
        plist.chmod(0o600)
        # launchd can briefly reject bootstrap while a booted-out job is
        # releasing its registration. Bound retries instead of failing restart.
        deadline = time.monotonic() + 10
        while launchctl("bootstrap", domain, str(plist)).returncode:
            if time.monotonic() >= deadline:
                raise RuntimeError("Could not start the runner launch agent in the logged-in macOS session.")
            time.sleep(0.5)
        return "started"
    return "running" if loaded else "stopped"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("run", "once", "start", "stop", "restart", "status"))
    parser.add_argument("--api", default=Config.api)
    parser.add_argument("--state-dir", type=Path, default=DEFAULT_STATE)
    parser.add_argument("--posts", type=int, default=100)
    parser.add_argument("--max-pending", type=int, default=64)
    args = parser.parse_args(argv)
    try:
        config = Config(args.api, args.state_dir, args.posts, args.max_pending)
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    try:
        if args.action in {"start", "stop", "restart", "status"}:
            state = read_state(config)
            summary = progress(config, state)
            summary["service"] = service(config, args.action)
            print(json.dumps(summary, indent=2))
            return 0
        stop = threading.Event()
        for sig in (signal.SIGINT, signal.SIGTERM):
            signal.signal(sig, lambda *_: stop.set())
        with runner_lock(config), httpx.Client(base_url=config.api, http2=False, trust_env=False,
                follow_redirects=False, timeout=httpx.Timeout(90, connect=5)) as client:
            runner = Runner(config, client)
            # Only the known local API can safely share this on-disk registry.
            if config.api == Config.api:
                from .settings import get_settings
                settings = get_settings()
                if not settings.relay_base:
                    runner.seed_local(settings.cache_path)
            while not stop.is_set():
                runner.cycle()
                if args.action == "once":
                    print(json.dumps(progress(config, runner.state), indent=2))
                    break
                stop.wait(10)
        return 0
    except RuntimeError as exc:
        # These exceptions contain only our own safe configuration messages.
        print(str(exc), file=sys.stderr)
        return 1
    except Exception:
        print("Runner stopped after an internal error; saved results and checkpoints are preserved.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
