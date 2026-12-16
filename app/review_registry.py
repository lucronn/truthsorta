"""Observed item identities and append-only review revisions; never fetch Truth."""
from __future__ import annotations

import json
import re
import time

from .cache import ResultCache, SCHEMA_VERSION, StoredResult, cache_key
from .errors import CacheError, ServiceError
from .images import image_identities, validate_images
from .models import AccountBrief, FeedPage, PostItem
from .review_evidence import clean_review_input
from .review_models import FactReview, ReviewRequest
from .settings import get_settings
from .text import clean_text


def inputs(body: ReviewRequest) -> dict:
    value = {"text": body.text, "context": body.context, "images": image_identities(body.image_urls),
             "item_type": body.item_type, "media_present": body.media_present}
    if not body.item_id and body.related_comments:
        value["related_comments"] = [item.model_dump() for item in body.related_comments]
    return value


def input_key(body: ReviewRequest) -> str:
    # Peer samples can grow on a rescrape; they must not repeatedly spend quota.
    # The original sample remains in the stored input/provenance.
    return cache_key("review-input", {"version": 1}, inputs(body))


def publication_key(body: ReviewRequest, digest=None) -> str:
    digest = digest or input_key(body)
    return cache_key("card-publication", {}, [body.item_id, digest]) if body.item_id else digest


def matches_item(body, fact):
    return fact.final_review is None or fact.final_review.item_id == body.item_id


def observed_input(item: PostItem, parent: PostItem | None = None) -> ReviewRequest:
    context = (f"Author: @{item.account.acct}. " if item.account.acct else "")
    context += f"Posted: {item.created_at}. " if item.created_at else ""
    if parent:
        context += f"Parent post: {parent.content_text}"
    if len(context) > 4000:
        context = context[:3940] + " [Parent context truncated to fit the review limit.]"
    images = []
    for media in item.media_attachments:
        url = media.url or media.preview_url
        if media.type != "image" or not url:
            continue
        try:
            url = validate_images([url])[0]
        except ValueError:
            continue
        if url not in images:
            images.append(url)
    return ReviewRequest(item_id=item.id, post_id=parent.id if parent else item.id,
                         text=item.content_text, context=context, image_urls=images[:4],
                         item_type="comment" if parent else "post", media_present=bool(item.media_attachments),
                         related_comments=getattr(item, "related_comments", []))


def legacy_public_item(body: ReviewRequest) -> PostItem:
    author = re.match(r"Author: @([^\s]+)\. ", body.context)
    date = re.search(r"(?:^| )Posted: ([^ ]+)\. ", body.context)
    acct = author[1] if author else None
    return PostItem(id=body.item_id, content_text=body.text, content_html="",
                    created_at=date[1] if date else None, account={"acct": acct},
                    url=f"https://truthsocial.com/@{acct}/posts/{body.item_id}" if acct else None,
                    media_attachments=[{"type": "image", "url": u} for u in body.image_urls])


def is_trump_account(item: PostItem) -> bool:
    return (item.account.acct or "").lower() == "realdonaldtrump" or item.account.id == "107780257626128497"


# Shared with the archive query so SQLite can use its partial index for keyset paging.
ARCHIVED_POST = "CASE WHEN json_valid({column}) THEN json_extract({column},'$.item_type') END='post'"

# Expression indexes also cover databases saved before author profiles existed.
_ACCOUNT_ID = "CASE WHEN json_valid(payload) THEN json_extract(payload,'$.account.id') END"
_ACCOUNT_HANDLE = """CASE WHEN json_valid(payload) THEN lower(trim(coalesce(
    nullif(json_extract(payload,'$.account.acct'),''),json_extract(payload,'$.account.username')))) END"""
# Legacy observations kept only the prefix "Author: @handle. " in their context.
_AUTHOR_PREFIX = """CASE WHEN json_valid(input_json) THEN lower(substr(
    json_extract(input_json,'$.context'),1,instr(json_extract(input_json,'$.context'),'. '))) END"""


def account_handle(account: AccountBrief) -> str:
    return (account.acct or account.username or "").strip().lower().removeprefix("@").removesuffix("@truthsocial.com")


def _handle_forms(handle: str) -> tuple[str, ...]:
    return (handle, "@" + handle, handle + "@truthsocial.com", "@" + handle + "@truthsocial.com")


def commenter_item_ids(db, author_key: str) -> set[str]:
    """Find candidate observations by ID and historical names, before validating their bindings."""
    kind, value = author_key.split(":", 1)
    handles, item_ids = set(), set()
    if kind == "acct":
        handles.add(value.lower())
        account_ids = {row[0] for row in db.execute(f"""SELECT DISTINCT {_ACCOUNT_ID}
            FROM item_display WHERE {_ACCOUNT_HANDLE} IN (?,?,?,?)""", _handle_forms(value.lower())) if row[0]}
    else:
        account_ids = {value}
    for account_id in account_ids:
        for row in db.execute(f"SELECT item_id,{_ACCOUNT_HANDLE} FROM item_display WHERE {_ACCOUNT_ID}=?", (account_id,)):
            item_ids.add(row[0])
            if row[1]:
                handles.add(row[1].removeprefix("@").removesuffix("@truthsocial.com"))
    for handle in handles:
        forms = _handle_forms(handle)
        prefixes = tuple(f"author: @{name}." for name in forms)
        item_ids.update(row[0] for row in db.execute(f"""
            SELECT item_id FROM item_display WHERE {_ACCOUNT_HANDLE} IN (?,?,?,?)
            UNION SELECT item_id FROM observed_items WHERE {_AUTHOR_PREFIX} IN (?,?,?,?)""", forms + prefixes))
    return item_ids


class ReviewRegistry(ResultCache):
    def __init__(self, path=None, **kwargs):
        super().__init__(path or get_settings().cache_path, **kwargs)
        with self._connection(write=True) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS observed_items (
                item_id TEXT PRIMARY KEY, input_json TEXT NOT NULL, observed_at REAL NOT NULL)""")
            db.execute(f"""CREATE INDEX IF NOT EXISTS archive_post_order
                ON observed_items(length(item_id) DESC, item_id DESC)
                WHERE {ARCHIVED_POST.format(column='input_json')}""")
            db.execute("""CREATE TABLE IF NOT EXISTS review_aliases (
                input_key TEXT PRIMARY KEY, result_key TEXT NOT NULL)""")
            db.execute("""CREATE TABLE IF NOT EXISTS item_reviews (
                item_id TEXT PRIMARY KEY, input_key TEXT NOT NULL, result_key TEXT NOT NULL,
                input_json TEXT NOT NULL)""")
            db.execute("""CREATE TABLE IF NOT EXISTS review_history (
                result_key TEXT NOT NULL, generation INTEGER NOT NULL, payload TEXT NOT NULL,
                completed_at REAL NOT NULL, PRIMARY KEY(result_key,generation))""")
            db.execute("""CREATE TABLE IF NOT EXISTS item_display (
                item_id TEXT PRIMARY KEY, input_key TEXT NOT NULL, payload TEXT NOT NULL)""")
            db.execute(f"CREATE INDEX IF NOT EXISTS display_account_id ON item_display({_ACCOUNT_ID})")
            db.execute(f"CREATE INDEX IF NOT EXISTS display_account_handle ON item_display({_ACCOUNT_HANDLE})")
            db.execute(f"CREATE INDEX IF NOT EXISTS observed_author_prefix ON observed_items({_AUTHOR_PREFIX})")
            db.execute("""CREATE TABLE IF NOT EXISTS card_review_drafts (
                key TEXT PRIMARY KEY, base_generation INTEGER NOT NULL, payload TEXT NOT NULL)""")

    def observe(self, bodies: list[ReviewRequest], items: list[PostItem] | None = None) -> None:
        displays = {item.id: item for item in (items or [])}
        with self._connection(write=True) as db:
            for body in bodies:
                if not body.item_id:
                    raise ValueError("Observed items require IDs")
                body = clean_review_input(body)
                self._move_clean_binding(db, body)
                db.execute("""INSERT INTO observed_items VALUES(?,?,?) ON CONFLICT(item_id)
                    DO UPDATE SET input_json=excluded.input_json,observed_at=excluded.observed_at""",
                           (body.item_id, body.model_dump_json(), time.time()))
                if body.item_id in displays:
                    self._display(db, body, displays[body.item_id])

    @staticmethod
    def _move_clean_binding(db, body: ReviewRequest) -> None:
        digest = input_key(body)
        binding = db.execute("SELECT * FROM item_reviews WHERE item_id=? AND input_key<>?", (body.item_id, digest)).fetchone()
        if not binding:
            return
        raw = ReviewRequest.model_validate_json(binding["input_json"])
        cleaned = clean_review_input(raw)
        if binding["input_key"] == input_key(raw) and input_key(cleaned) == digest:
            db.execute("UPDATE item_reviews SET input_key=?,input_json=? WHERE item_id=?",
                       (digest, cleaned.model_dump_json(), body.item_id))
            db.execute("INSERT OR IGNORE INTO review_aliases VALUES(?,?)", (digest, binding["result_key"]))

    @staticmethod
    def _display(db, body: ReviewRequest, item: PostItem) -> None:
        if item.id != body.item_id or clean_text(item.content_text) != clean_text(body.text):
            raise ValueError("Display metadata must match observed input")
        # Never retain upstream raw payloads or HTML in this public view.
        value = PostItem.model_validate(item.model_dump()).model_copy(update={
            "raw": None, "content_html": "", "content_text": clean_text(item.content_text),
        })
        previous = db.execute("SELECT input_key,payload FROM item_display WHERE item_id=?", (item.id,)).fetchone()
        if previous and previous["input_key"] == input_key(body):
            old = PostItem.model_validate_json(previous["payload"])
            # Older captures omitted profile pictures; don't erase richer metadata.
            account = {**old.account.model_dump(), **value.account.model_dump(exclude_none=True)}
            value.account = type(value.account).model_validate(account)
        db.execute("""INSERT INTO item_display VALUES(?,?,?) ON CONFLICT(item_id)
            DO UPDATE SET input_key=excluded.input_key,payload=excluded.payload""",
                   (item.id, input_key(body), value.model_dump_json()))

    def backfill_display(self, items: list[PostItem]) -> int:
        """Fill compatible public metadata without replacing canonical inputs/results."""
        count = 0
        with self._connection(write=True) as db:
            for item in items:
                row = db.execute("SELECT input_json FROM observed_items WHERE item_id=?", (item.id,)).fetchone()
                if not row:
                    continue
                body = ReviewRequest.model_validate_json(row[0])
                if item.content_text != body.text:
                    continue
                # Captures must agree with ingestion attribution, not just the ID.
                author = f"Author: @{item.account.acct}. " if item.account.acct else ""
                if not author or not body.context.startswith(author):
                    continue
                candidate = observed_input(item)
                if not body.context.startswith(candidate.context):
                    continue
                if candidate.image_urls != body.image_urls or candidate.media_present != body.media_present:
                    continue
                self._display(db, body, item)
                count += 1
        return count

    def cached_feed(self, limit: int, max_id: str | None) -> FeedPage:
        with self._connection() as db:
            rows = db.execute("""SELECT d.payload FROM item_display d JOIN observed_items o USING(item_id)
                WHERE json_extract(o.input_json,'$.item_type')='post'
                AND lower(json_extract(d.payload,'$.account.acct'))='realdonaldtrump'
                AND (? IS NULL OR (length(d.item_id),d.item_id)<(length(?),?))
                ORDER BY length(d.item_id) DESC,d.item_id DESC LIMIT ?""", (max_id, max_id, max_id, limit + 1)).fetchall()
        posts = [PostItem.model_validate_json(row[0]) for row in rows[:limit]]
        return FeedPage(posts=posts, next_cursor=posts[-1].id if len(rows) > limit else None, stale=True)

    def observed(self, item_id: str) -> ReviewRequest:
        with self._connection() as db:
            row = db.execute("SELECT input_json FROM observed_items WHERE item_id=?", (item_id,)).fetchone()
        if not row:
            raise ServiceError("review_item_unknown")
        try:
            return ReviewRequest.model_validate_json(row[0])
        except ValueError:
            raise CacheError("cache_invalid") from None

    def canonical(self, body: ReviewRequest) -> ReviewRequest:
        if not body.item_id:
            if body.post_id:
                raise ServiceError("review_item_mismatch")
            return clean_review_input(body)
        observed = self.observed(body.item_id)
        if (body.post_id and observed.post_id != body.post_id) or clean_text(observed.text) != clean_text(body.text) or any(
            getattr(observed, name) != getattr(body, name)
            for name in ("image_urls", "item_type", "media_present")
        ):
            raise ServiceError("review_item_mismatch")
        # Attribution and peer context come from ingestion, not a public caller.
        return observed.model_copy(update={"use_cache": body.use_cache, "regrade_only": body.regrade_only})

    def lookup(self, body: ReviewRequest) -> tuple[str, StoredResult] | None:
        digest = input_key(body)
        scoped = publication_key(body, digest)
        with self._connection() as db:
            bound = db.execute("SELECT * FROM item_reviews WHERE item_id=?", (body.item_id,)).fetchone() if body.item_id else None
            if bound and bound["input_key"] != digest:
                if body.use_cache or body.regrade_only:
                    raise ServiceError("review_content_changed")
                return None
            alias = db.execute("""SELECT result_key FROM review_aliases WHERE input_key IN (?,?)
                ORDER BY input_key=? DESC LIMIT 1""", (scoped, digest, scoped)).fetchone()
        key = bound["result_key"] if bound else alias[0] if alias else None
        if not key:
            return None
        row = self.read_many([key], FactReview, "sourced-review").get(key)
        if row is None:
            raise CacheError("cache_invalid")
        return (key, row) if matches_item(body, row.value) else None

    def job_key(self, body):
        digest = input_key(body)
        if body.item_id:
            # Let a queue entry from before item-scoped keys finish under its existing lease.
            with self._connection() as db:
                if db.execute("SELECT 1 FROM sqlite_master WHERE name='review_queue'").fetchone() and db.execute(
                    "SELECT 1 FROM review_queue WHERE key=? AND json_extract(input_json,'$.item_id')=?",
                    (digest, body.item_id)).fetchone():
                    return digest
        return publication_key(body, digest)

    def remember(self, body: ReviewRequest, key: str, *, refresh=False) -> None:
        with self._connection(write=True) as db:
            row = db.execute("SELECT * FROM results WHERE key=? AND kind='sourced-review'", (key,)).fetchone()
            if not row:
                raise CacheError("cache_invalid")
            db.execute("INSERT OR IGNORE INTO review_history VALUES(?,?,?,?)",
                       (key, row["generation"], row["payload"], row["completed_at"]))
            digest = input_key(body)
            suffix = "DO UPDATE SET result_key=excluded.result_key" if refresh else "DO NOTHING"
            alias = publication_key(body, digest) if json.loads(row["payload"]).get("final_review") else digest
            db.execute("INSERT INTO review_aliases VALUES(?,?) ON CONFLICT(input_key) " + suffix, (alias, key))
            if body.item_id:
                suffix = ("DO UPDATE SET input_key=excluded.input_key,result_key=excluded.result_key,input_json=excluded.input_json"
                          if refresh else "DO NOTHING")
                db.execute("INSERT INTO item_reviews VALUES(?,?,?,?) ON CONFLICT(item_id) " + suffix,
                           (body.item_id, digest, key, body.model_dump_json()))

    def pending_draft(self, claim):
        with self._connection() as db:
            row = db.execute("""SELECT d.payload FROM card_review_drafts d LEFT JOIN results r USING(key)
                WHERE d.key=? AND d.base_generation=coalesce(r.generation,0)""", (claim.key,)).fetchone()
        return FactReview.model_validate_json(row[0]) if row else None

    def stage_draft(self, claim, draft):
        with self._connection(write=True) as db:
            saved = db.execute("""INSERT INTO card_review_drafts(key,base_generation,payload)
                SELECT j.key,coalesce(r.generation,0),? FROM jobs j LEFT JOIN results r USING(key)
                WHERE j.key=? AND j.owner=? AND j.generation=? AND j.lease_until>?
                ON CONFLICT(key) DO UPDATE SET base_generation=excluded.base_generation,payload=excluded.payload""",
                (draft.model_dump_json(), claim.key, claim.owner, claim.generation, time.time())).rowcount
        if not saved:
            raise CacheError("cache_busy")

    def publish_card(self, body, claim, draft, *, ask=None):
        from .card_review import finalize_card
        final = finalize_card(body, draft, self, ask=ask)
        if not self.complete(claim, final, "sourced-review", body=body):
            raise CacheError("cache_busy")
        return final

    def complete(self, claim, value, kind, *, body=None):
        # Archive the old generation before ResultCache atomically advances it.
        # Every previous value is already archived by remember; this also covers
        # legacy values first encountered by an explicit refresh.
        if kind == "sourced-review":
            from .card_review import valid_final_review
            from .free_review import routine_review
            excluded = (body is not None and body.item_type == "comment" and value.provider == "local"
                        and routine_review(body) is not None)
            if not excluded and (body is None or not valid_final_review(body, value)):
                raise ServiceError("agent_invalid_response")
            with self._connection(write=True) as db:
                db.execute("""INSERT OR IGNORE INTO review_history
                    SELECT key,generation,payload,completed_at FROM results WHERE key=? AND kind=?""", (claim.key, kind))
        saved = super().complete(claim, value, kind)
        if saved and kind == "sourced-review":
            with self._connection(write=True) as db:
                db.execute("DELETE FROM card_review_drafts WHERE key=? AND base_generation<?", (claim.key, claim.generation))
        return saved

    def publish_supplement(self, body, expected_key, expected_generation, value: FactReview, *, archived=False) -> bool:
        """Attach a separate research revision only if the observed item is current."""
        from .card_review import finalize_card, content_hash, subject_hash, valid_final_review
        try:
            found = self.lookup(body)
        except ServiceError as exc:
            if exc.code == "review_content_changed":
                return False
            raise
        if found is None or found[0] != expected_key or found[1].generation != expected_generation:
            return False
        if archived and (not valid_final_review(body, value) or value.final_review.draft_hash != content_hash(found[1].value)):
            return False
        value = finalize_card(body, value, self)
        digest = input_key(body)
        payload = value.model_dump_json()
        key = cache_key("supplemented-review", {"version": 1},
                        {"item_id": body.item_id, "prior_key": expected_key, "prior_generation": expected_generation,
                         "content": content_hash(value)})
        now = time.time()
        with self._connection(write=True) as db:
            live = db.execute("""SELECT i.input_key, i.result_key, i.input_json AS saved_input, o.input_json, r.generation, r.payload, r.completed_at
                FROM item_reviews i JOIN observed_items o USING(item_id)
                JOIN results r ON r.key=i.result_key WHERE i.item_id=?""", (body.item_id,)).fetchone()
            if (not live or live["input_key"] != digest or live["result_key"] != expected_key
                    or live["generation"] != expected_generation
                    or input_key(ReviewRequest.model_validate_json(live["saved_input"] if archived else live["input_json"])) != digest):
                return False
            if archived and subject_hash(ReviewRequest.model_validate_json(live["saved_input"])) != value.final_review.subject_hash:
                return False
            db.execute("INSERT OR IGNORE INTO review_history VALUES(?,?,?,?)",
                       (expected_key, expected_generation, live["payload"], live["completed_at"]))
            db.execute("INSERT INTO results VALUES(?,?,?,?,?,?)", (key, "sourced-review", payload, 1, now, SCHEMA_VERSION))
            db.execute("INSERT INTO review_history VALUES(?,?,?,?)", (key, 1, payload, now))
            db.execute("UPDATE item_reviews SET result_key=? WHERE item_id=?", (key, body.item_id))
            db.execute("INSERT OR REPLACE INTO review_aliases VALUES(?,?)", (publication_key(body, digest), key))
        return True

    def saved_input(self, item_id: str, *, current=False) -> ReviewRequest:
        with self._connection() as db:
            if current:
                row = db.execute("""SELECT b.input_json AS saved, o.input_json AS observed FROM observed_items o
                    LEFT JOIN item_reviews b USING(item_id) WHERE o.item_id=?""", (item_id,)).fetchone()
            else:
                row = db.execute("SELECT input_json AS saved, NULL AS observed FROM item_reviews WHERE item_id=?",
                                 (item_id,)).fetchone()
        if not row:
            raise ServiceError("cached_review_missing")
        try:
            observed = ReviewRequest.model_validate_json(row["observed"]) if row["observed"] is not None else None
            saved = ReviewRequest.model_validate_json(row["saved"]) if row["saved"] is not None else None
            if observed and saved and input_key(observed) != input_key(saved):
                raise ServiceError("review_content_changed")
            # Keep the actual peer sample from the completed review whenever
            # its binding exists. Peers may have grown since observation.
            return (saved or observed).model_copy(update={"use_cache": True, "regrade_only": True})
        except ValueError:
            raise CacheError("cache_invalid") from None
