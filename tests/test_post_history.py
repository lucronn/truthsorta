import pytest

from app.models import FeedPage
from app import card_review_batch
from app.post_history import Config, History, inventory, next_page, read_history, save_state, submit_posts
from app.review_models import ReviewRequest
from app.review_queue import ReviewQueue
from test_rankings import item
from test_review_batch import batch_provider


def test_unique_older_originals_empty_pages_and_checkpoint_resume(tmp_path):
    store = ReviewQueue()
    cfg = Config(state_dir=tmp_path / "history")
    state = read_history(cfg, store, 2, "900")
    first = FeedPage(posts=[item(890), item(890), item(880, "other"), item(900)], next_cursor="875")
    state = next_page(state, first)
    assert state.ids == ["890"] and state.more
    state = next_page(state, FeedPage(posts=[], next_cursor="870"))
    save_state(cfg, state.model_dump())
    restored = read_history(cfg, store, 2, "900")
    assert restored == state
    with pytest.raises(ValueError):
        read_history(cfg, store, 3, "900")
    for page in (FeedPage(posts=[], next_cursor="870"), FeedPage(posts=[], stale=True)):
        with pytest.raises(ValueError):
            next_page(restored, page)
    done = next_page(restored, FeedPage(posts=[item(860), item(855)], next_cursor="855"))
    assert done.ids == ["890", "860"] and not done.more


def test_scoped_worker_only_reviews_its_posts_and_reuses_committed_results(batch_provider):
    store = ReviewQueue()
    post, unrelated = [ReviewRequest(item_id=i, text="Apollo 11 landed in 1969.", context="Author: @realDonaldTrump. ")
                       for i in ["801", "802"]]
    comment = ReviewRequest(item_id="803", item_type="comment", post_id="801", text="I saw Apollo 11.",
                            context="Author: @another. ")
    store.observe([post, unrelated, comment])
    state = History(before="900", cursor=None, target=1, ids=["801"])
    counts, missing = inventory(store, state)
    assert counts["unsubmitted"] == 1 and missing == ["801"]
    submit_posts(store, [p.item_id for p in (post, unrelated, comment)])
    assert inventory(store, state)[0]["pending"] == 1
    assert store.run_once(only_posts=("801", "803"))
    assert inventory(store, state) == ({"reviewed": 1}, [])
    assert not store.run_once(only_posts=("801", "803"))
    assert all(s.status == "pending" for s in store.snapshot(["802", "803"]).items.values())


def test_collected_posts_share_the_normal_final_publication_gate(batch_provider, monkeypatch):
    store = ReviewQueue()
    posts = [ReviewRequest(item_id=i, text="Apollo 11 landed in 1969.", context="Author: @realDonaldTrump. ")
             for i in ("841", "842", "843", "844", "845", "846")]
    ids = tuple(p.item_id for p in posts)
    store.observe(posts)
    submit_posts(store, list(ids))
    groups = []

    def checked(header, messages, record):
        group = [item["card_id"] for item, images in messages]
        groups.append(group)
        return card_review_batch.RawAnswers(items=[{"card_id": i, "decision": "approve"} for i in group])

    monkeypatch.setattr(card_review_batch, "request_group", checked)
    editor = card_review_batch.BatchedEditor(lambda _n, _usage: None, fill_seconds=0.2)
    try:
        assert store.run_once(only_posts=ids, editor=editor)
    finally:
        editor.close()
    state = History(before="900", cursor=None, target=len(ids), ids=list(ids))
    assert inventory(store, state) == ({"reviewed": len(ids)}, [])
    assert len(groups) == 1 and set(groups[0]) == set(ids)


def test_fresh_worker_can_process_a_new_post_while_an_older_retry_remains_eligible(batch_provider, monkeypatch):
    store = ReviewQueue()
    old, first, second = [ReviewRequest(item_id=i, text="Apollo 11 landed in 1969.", context="Author: @realDonaldTrump. ")
                          for i in ("850", "851", "852")]
    ids = (old.item_id, first.item_id, second.item_id)
    store.observe([old, first, second])
    submit_posts(store, ids)
    key = store.job_key(old)
    lease = store.claim_many([key])[key]
    store.release(lease)
    with store._connection(write=True) as db:
        db.execute("UPDATE review_queue SET attempts=1, phase='retrying' WHERE key=?", (key,))
    monkeypatch.setattr("app.review_queue.MAX_BATCH", 1)
    assert store.run_once(only_posts=ids, prefer_unstarted=True)
    assert store.snapshot([first.item_id]).items[first.item_id].phase == "final_review"
    assert store.run_once(only_posts=ids, prefer_unstarted=True)
    snapshot = store.snapshot(ids)
    assert [snapshot.items[i].phase for i in ids] == ["retrying", "final_review", "final_review"]
    assert all(snapshot.items[i].result is None for i in ids)
    assert store.run_once(only_posts=ids)
    assert store.run_once(only_posts=ids)
    assert [store.snapshot([i]).items[i].status for i in ids] == ["pending", "done", "done"]
    assert store.run_once(only_posts=ids)
    assert [store.snapshot([i]).items[i].status for i in ids] == ["done", "done", "done"]
