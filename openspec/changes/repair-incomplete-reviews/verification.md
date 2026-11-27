# Verification — November 26, 2026

## Diagnosis and corrections
- The live queue contained three failed recent posts: two invalid model responses and one failed source-retrieval stage. Another three observed older posts had no completed review.
- A reproduced Gemini image response contained four legitimate passage references; the wire parser previously allowed only three. The bound now matches the saved claim's capacity of five, with unknown-reference validation intact.
- Individual failed queries no longer discard successful evidence. Total retrieval failure can still yield a content-harm assessment with explicitly unverified claims and coverage limits.
- Increased output headroom for complex planning/synthesis, clarified image-only claim extraction, and retained all final evidence and attribution validators.
- Transient failures receive three persisted attempts, respecting cooldowns. Retried groups split into individual items. A configured Google model can handle Mercury's final text attempt, with separate quota and accurate provenance.
- Missing-review retries use cache-first batch submission. Temporary polling failures reconnect without starting inference. Known content scores are displayed even when factual risk is unresolved; genuine missing scores remain blank.

## Tests
- Python: **307 passed**.
- Browser: **36 passed**, desktop and mobile, including new reconnect, scheduled retry, cache-first manual retry and incomplete-evidence display cases.
- Frontend production build passed.
- Strict OpenSpec validation passed.
- Live Google batch-path probe completed in 2.52 seconds and returned a valid opinion review.

## Actual-item recovery
Replayed only failed/missing observed inputs in an isolated SQLite copy. No new Truth feed scraping was performed. Six completed assessments were then imported through result claims and item bindings; their validated results were reused rather than generated again during import.

All **318 existing result payloads** retain their original hashes. SQLite backup and the import manifest are under ignored `data/review-recovery/`. Provider call accounting from isolated checks was merged without duplicate timestamps.

After restarting the local preview, the live API returned completed harm reviews for **20 of 20 observed posts**, with **zero missing scores** and **zero provider calls** on lookup. A browser check rendered saved input content against the live review API and confirmed **20 reviewed posts, zero blank/unavailable meters, zero page errors**. External media requests were blocked in that check to avoid refetching Truth assets. Screenshot and machine-readable evidence remain under `data/review-recovery/`.

Completed zero-point content scores with unresolved factual claims are labeled content only; this repair does not label uncertainty as falsity or harmlessness. Production, Kali, tunnels and credentials were not redeployed or rotated.
