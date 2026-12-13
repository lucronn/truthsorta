"""Attribution and completed research required for the presidential editorial rating."""
from contextlib import closing
from pathlib import Path
import re
import sqlite3
import unicodedata

from .cache import cache_key
from .review_assertions import post_claim_indices
from .review_evidence import attributable_assertion
from .review_models import FactReview, ReviewRequest


FORECAST = re.compile(r"\b(?:predicts?|forecasts?|expects?|will|going to|would|might|could)\b", re.I)
RESHARE = re.compile(r"^(?:RT|repost)\s*:", re.I)


def _wording(value):
    return " ".join(unicodedata.normalize("NFC", value).split())


def claim_identity(body, fact, i):
    from .card_review import subject_hash
    statement = _wording(fact.claims[i].claim)
    occurrence = sum(_wording(c.claim) == statement for c in fact.claims[:i])
    return cache_key("observed-claim", {}, (subject_hash(body), statement, occurrence))


def editorial_lie_indices(body: ReviewRequest, fact: FactReview, cache_path: Path) -> list[int]:
    """Keep public evidence findings intact. Only rate the speaker's own assertions."""
    if not body.presidential_post or not body.text.strip() or RESHARE.match(body.text.lstrip()):
        return []
    researched = {n.claim_index for n in fact.claim_research
                  if n.status == "inconclusive" and n.sources_reviewed > 0 and not n.rebuttal}
    if not researched:
        return []
    candidates = [i for i in sorted(researched & post_claim_indices(body, fact))
                  if fact.claims[i].verdict == "unverifiable"
                  and not FORECAST.search(fact.claims[i].claim)
                  and attributable_assertion(fact.claims[i].claim, body, fact, linked=False)]
    if not candidates:
        return []
    # When extended research is enabled it supersedes the original search.
    # Never infer exhaustion from a failed fetch, a prediction or a queued retry.
    ledger = cache_path.parent / "claim-recovery" / "claims.sqlite3"
    if not ledger.exists():
        return candidates
    identities = {claim_identity(body, fact, i): i for i in candidates}
    placeholders = ",".join("?" for _ in identities)
    try:
        with closing(sqlite3.connect(ledger.resolve().as_uri() + "?mode=ro", uri=True, timeout=0.1)) as db:
            rows = db.execute(f"""SELECT identity FROM claims WHERE identity IN ({placeholders})
                AND post_id=? AND state='done' AND outcome='insufficient_record'""",
                (*identities, body.item_id))
            return sorted(identities[row[0]] for row in rows)
    except (sqlite3.Error, OSError):
        return []
