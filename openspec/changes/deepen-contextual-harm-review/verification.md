# Verification

Validated locally on 2026-11-26.

- Python offline suite: **216 passed**. Network is blocked by the test fixture. Coverage includes conservative skips, media and short-code preservation, first-100 candidate bounds, no preliminary model scoring, full input/context, finding provenance, unsupported intent/coordination rejection, failure behavior, concurrency and durable reuse.
- Browser suite: **20 passed** across desktop and mobile, including no calls for routine replies, hidden pending/benign/uncertain/failed comments, accurate counts/retry, finding explanations, citations, and preserved prior dialog behavior.
- Frontend TypeScript/Vite production build: passed.
- Strict OpenSpec validation: passed.
- Inspected desktop filtered-comment and mobile finding screenshots. Comments appear only after qualifying reviews, with exclusions/failures disclosed and evidence/limitations available in the dialog.
- Local API restarted on `127.0.0.1:18787`. Health and candidate OpenAPI route checked. A routine comment returned `skipped` with no score. A sourced coded-hate review returned `show` with both fact and combined harm cache hits after restart.
- Existing low-level paid harm cache identity matched the pre-change baseline. Contextual source reviews deliberately use a new rubric identity; old results remain on disk. No bulk cache refresh or deletion.

## Semantic model check

Ran the 17-case curated corpus against the existing configured `gpt-6.1-terra` provider, with at most two concurrent requests. Two routine cases made no provider call. The first run passed **16/17**: the coded-antisemitism case returned an invalid review, which the API correctly withheld as unavailable. A diagnostic retry produced a valid sourced review identifying coded hate, conspiratorial targeting and exclusionary rhetoric. That actual response was validated and saved through the regular cache without another paid request. Regrading the saved results passed **17/17**.

The corpus covers ordinary policy disagreement, innocent numeric usage, ambiguous wording, counterspeech and rejection of a harmful parent, as well as coded targeting, dehumanization, mobilized harassment, misinformation, explicit deceptive intent and a threat beyond the previous short excerpt. These small synthetic checks demonstrate these cases, not population precision/recall or comprehensive campaign detection. Invalid provider output can still require an explicit retry; it never becomes a displayed harmful comment.

Reports and the diagnostic response are in ignored `data/evals/`. The opt-in runner documents and preserves these limits. The implementation does not infer a global network from sampled repetition, and disinformation requires evidence beyond a false statement.

No Truth Social requests, production deployment, Kali/tunnel changes, or credential changes were made for this work. Live calls were limited to synthetic model evaluation. The local reader remains at `http://127.0.0.1:5173`.
