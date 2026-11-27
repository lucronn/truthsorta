import multiprocessing
import sqlite3
import time

import pytest
from pydantic import BaseModel, Field

from app.cache import ResultCache, cache_key
from app.errors import CacheError


class Result(BaseModel):
    score: int = Field(ge=0, le=100)


def _put(store, key, score):
    claim = store.claim_many([key])[key]
    assert claim.state == "owned"
    assert store.complete(claim, Result(score=score), "test")


def test_restart_retains_old_and_many_results(tmp_path):
    path = tmp_path / "scores.db"
    store = ResultCache(path)
    for i in range(520):
        _put(store, str(i), i % 100)
    with sqlite3.connect(path) as connection:
        connection.execute("UPDATE results SET completed_at=1")
    restarted = ResultCache(path)
    rows = restarted.read_many([str(i) for i in range(520)], Result, "test")
    assert len(rows) == 520
    assert rows["0"].value.score == 0
    assert restarted.claim_many(["0"])["0"].state == "ready"
    assert path.stat().st_mode & 0o777 == 0o600


def test_storage_unavailable_and_corrupt_payload(tmp_path):
    parent = tmp_path / "not-a-directory"
    parent.write_text("fixture")
    with pytest.raises(CacheError):
        ResultCache(parent / "cache.db")
    store = ResultCache(tmp_path / "cache.db")
    _put(store, "x", 1)
    with sqlite3.connect(store.path) as connection:
        connection.execute("UPDATE results SET payload=?", ('{"score":999}',))
    with pytest.raises(CacheError, match="Stored result"):
        store.read_many(["x"], Result, "test")


def test_semantic_key_changes_and_unambiguous_parts():
    config = {"model": "model-a", "rubric": "v1"}
    key = cache_key("harm", config, "text")
    assert key == cache_key("harm", dict(reversed(list(config.items()))), "text")
    assert key != cache_key("harm", {**config, "model": "model-b"}, "text")
    assert key != cache_key("harm", {**config, "rubric": "v2"}, "text")
    assert cache_key("brief", config, ["a\0b", "c"]) != cache_key("brief", config, ["a", "b\0c"])


def test_refresh_preserves_success_and_shares_generation(tmp_path):
    store = ResultCache(tmp_path / "cache.db")
    _put(store, "x", 5)
    baseline = {"x": store.read_many(["x"], Result, "test")["x"].generation}
    refresh = store.claim_many(["x"], after=baseline)["x"]
    assert refresh.state == "owned"
    assert store.claim_many(["x"], after=baseline)["x"].state == "waiting"
    store.fail(refresh, "agent_failed")
    assert store.read_many(["x"], Result, "test")["x"].value.score == 5
    assert store.claim_many(["x"])["x"].state == "ready"
    assert store.claim_many(["x"], after=baseline)["x"].state == "backoff"
    with sqlite3.connect(store.path) as connection:
        connection.execute("UPDATE jobs SET retry_at=0")
    refresh = store.claim_many(["x"], after=baseline)["x"]
    assert store.complete(refresh, Result(score=10), "test")
    assert store.claim_many(["x"], after=baseline)["x"].state == "ready"


def test_expired_owner_is_fenced(tmp_path):
    store = ResultCache(tmp_path / "cache.db")
    old = store.claim_many(["x"])["x"]
    with sqlite3.connect(store.path) as connection:
        connection.execute("UPDATE jobs SET lease_until=0")
    new = store.claim_many(["x"])["x"]
    assert new.generation > old.generation
    assert not store.complete(old, Result(score=99), "test")
    store.fail(old, "agent_failed")
    assert store.complete(new, Result(score=2), "test")


def _worker(path, start, calls, output):
    store = ResultCache(path)
    start.wait(10)
    while True:
        claim = store.claim_many(["same"])["same"]
        if claim.state == "ready":
            output.put(store.read_many(["same"], Result, "test")["same"].value.score)
            return
        if claim.state == "owned":
            with calls.get_lock():
                calls.value += 1
            time.sleep(0.1)
            assert store.complete(claim, Result(score=15), "test")
        else:
            time.sleep(0.01)


def test_processes_share_one_computation(tmp_path):
    context = multiprocessing.get_context("spawn")
    start, calls, output = context.Event(), context.Value("i", 0), context.Queue()
    workers = [context.Process(target=_worker, args=(str(tmp_path / "shared.db"), start, calls, output)) for _ in range(3)]
    for worker in workers:
        worker.start()
    start.set()
    try:
        assert [output.get(timeout=15) for _ in workers] == [15, 15, 15]
        for worker in workers:
            worker.join(5)
            assert worker.exitcode == 0
        assert calls.value == 1
    finally:
        for worker in workers:
            if worker.is_alive():
                worker.terminate()
                worker.join(5)


def test_overlapping_claims_do_not_acquire_owned_keys(tmp_path):
    store = ResultCache(tmp_path / "cache.db")
    first = store.claim_many(["B", "A"])
    second = store.claim_many(["B", "C"])
    assert [first[k].state for k in ["A", "B"]] == ["owned", "owned"]
    assert second["B"].state == "waiting"
    assert second["C"].state == "owned"
    for key, claim in first.items():
        assert store.complete(claim, Result(score=1), "test")
    assert store.complete(second["C"], Result(score=2), "test")
    assert store.claim_many(["B"])["B"].state == "ready"


def _abandoned_worker(path, output):
    store = ResultCache(path)
    output.put(store.claim_many(["abandoned"])["abandoned"])
    time.sleep(10)


def test_killed_worker_can_be_recovered(tmp_path):
    context = multiprocessing.get_context("spawn")
    output = context.Queue()
    path = tmp_path / "recovery.db"
    worker = context.Process(target=_abandoned_worker, args=(str(path), output))
    worker.start()
    try:
        old = output.get(timeout=10)
    finally:
        worker.terminate()
        worker.join(5)
    with sqlite3.connect(path) as connection:
        connection.execute("UPDATE jobs SET lease_until=0")
    store = ResultCache(path)
    recovered = store.claim_many(["abandoned"])["abandoned"]
    assert recovered.state == "owned"
    assert not store.complete(old, Result(score=99), "test")
    assert store.complete(recovered, Result(score=10), "test")
