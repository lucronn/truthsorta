# Verification — November 26, 2026

## Implementation
- Direct Mercury-3 text reviews, low reasoning, bounded structured output. Google Gemini 3.5 Flash-Lite handles images using the existing billing-disabled project.
- Up to eight compatible text items share planning and synthesis. Source queries are deduplicated without dropping other items' queries. Evidence volume is bounded and truncation disclosed.
- Persistent SQLite queue, two local workers, 120-second work budget, 150-second fenced leases, independent commits and explicit errors/backoff. Polling does not enqueue, retry or consume inference quota.
- Saved results bypass pending inference. Reader batches observed IDs, reports phases, retains refresh/regrade behavior and filters routine/non-harmful comments.

## Automated checks
- `.venv/bin/python -m pytest -q`: **300 passed**. Includes batch call reduction, independent invalid-item rejection, missing/duplicate identity behavior, every item's query coverage, restart recovery, concurrent workers, actual startup worker processing, Google image routing, cache provenance and read-only polling.
- `bun run --cwd web build`: passed.
- Playwright desktop and mobile: **30 passed**. Includes 100 comments submitted in one request, saved content appearing while another review remains pending, quota failures, original evidence retained after a failed recheck, factuality/authority composition, dialogs and filtering. An earlier run was interrupted by an in-progress frontend edit; the full stable rerun passed.
- `openspec validate speed-up-batched-reviews --strict`: passed.
- Inspected mobile contextual-findings screenshot; controls, findings and source details remain readable.

## Live measurements
No live Truth scraping or real-feed rescoring was used. Mercury's live fixture batch used previously retrieved NASA/ADL source documents:
- Five reviews: **two provider calls**, 4.319 seconds planning + 12.555 seconds synthesis; 16.936 seconds total worker time.
- Supported historical claim, incorrect date, personal opinion and an unsupported allegation received supported, disputed, opinion and unverifiable verdicts respectively.
- The coded-hate fixture identified coded hate, conspiratorial targeting and exclusionary rhetoric, while leaving its unsupported factual allegation unverifiable. Contextual documentation was not treated as disproof of that allegation.
- Saved batch lookup: 29 ms in the initial run; 121 ms on a subsequent process run, with **zero provider calls** on the repeat.
- Google synthetic-image review: **2.3 seconds**, two successful calls, image assessed, no invented harmful finding.

These small checks do not establish equivalence to Terra or a latency guarantee for live web retrieval. Fresh source retrieval still contributes latency. Local provider ceilings are not upstream quota guarantees.

## Local activation and preservation
- Backed up SQLite using its backup API and backed up the local environment file; private artifacts are ignored and mode 0600.
- Activated Mercury + Google only in the local preview and restarted its two managed services.
- All **303 pre-activation result rows** retain identical payload hashes.
- After restart, API and reader returned HTTP 200. Ten existing saved posts returned completed reviews with **zero provider calls**.
- Production, Kali services, tunnels and credentials were not rotated or redeployed. Legacy score/brief agent configuration is preserved.
- Detailed measurements and backup manifest remain under ignored `data/speed-review-check/`; image check under `data/free-review-check/google-vision-speed.json`.

## Provider lifecycle
Inception's primary documentation announces API closure on December 28, 2026. `docs/reviews.md` documents switching to the configured Google project without invalidating saved scores. No automatic paid fallback is enabled.
