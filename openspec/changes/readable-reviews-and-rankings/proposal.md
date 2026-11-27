# Proposal

## Why

Dense reviews bury the verdict and blur original claims with reviewer paraphrases. Readers also need a fast way to find the most concerning saved posts and comments without buying another round of analysis.

## What Changes

- Lead reviews with an at-a-glance explanation, claim counts, readable typography, and direct links to facts and harm details.
- Collapse score rationales, calculations, extended findings, limitations, and ranking explanations by default; keep the score, verdict, concise takeaway and essential uncertainty visible first.
- Prefix original quoted passages with `CLAIM:`; explicitly distinguish reviewer paraphrases and image interpretations from verbatim text.
- Add cache-only top-20 views for Trump posts by sourced factuality risk and by combined harm, and unique commenters by their highest-harm reviewed comment, with username, avatar, comment, explanation, and sources.
- Persist public display metadata during normal ingestion, retain coverage counts, and reuse local captures where available. Never imply the sampled rankings cover all of Truth Social.

## Capabilities

### New Capabilities

- `review-readability`: Scannable, accessible reviews with accurate original-word attribution.
- `saved-review-rankings`: Persistent, transparent ranked views of completed reviews.

### Modified Capabilities

None; the project has no archived main specs yet.

## Impact

FastAPI gains a read-only rankings endpoint and public metadata storage. React gains a top-20 page and clearer review presentation. No new provider, scraping job, score weights, result-cache invalidation, production deployment, or secret changes.
