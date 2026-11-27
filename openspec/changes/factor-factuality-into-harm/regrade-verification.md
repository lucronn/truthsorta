# Saved-evidence regrade verification — 2026-11-26

Applied `impact-v2` to **36 compatible saved readings**, including **10 posts** matched to existing author/date inputs inside documented presidential periods. **48 legacy-format source records** were preserved and reported as incompatible; **15 synthetic evaluation records** were excluded. No legacy result was fabricated or overwritten to make it compatible.

The regrade command disables network connections in its process and made no provider, search, image-analysis or Truth calls. A single bounded, unscored feed request was used beforehand to obtain current author/date attribution metadata; an existing local feed snapshot was also reused. This did not recheck any claims. Other browser checks used fixtures or captured feed responses with cached-only review requests.

Evidence and caching:

- A SQLite backup and fingerprints of **142 original non-composition cache rows** were taken before changes. All payloads, completion timestamps and generations remained identical after the regrade.
- Representative paid harm/source cache keys remained identical. The source extraction prompt, provider schema and review key inputs are unchanged; `regrade_only` is a cache control and is excluded from paid identities.
- The second bulk run reused **all 36** new derived grades without recalculation or new evidence work.
- Local API calls for all **10** matched presidential posts returned both source and grading cache hits, the expected new scores and unchanged original source-check dates.
- Actual saved readings rendered on desktop and mobile, with a high-risk score, authority breakdown, evidence dates and no horizontal overflow or JavaScript errors. Screenshots were visually inspected.

Examples from the saved readings: the GDP-statistics post moved **25 → 60**, the Iowa monitoring post **10 → 45**, another Iowa post **10 → 53**, and the NATO/weapons-production post **25 → 60**. The Thanksgiving greeting remained **0**. Unverified-only readings retained zero identified points but display **Risk unresolved** instead of minimal harm. These are changes in the transparent grading policy, not new factual findings or measured changes in real-world harm.

Validation:

- Full offline Python suite: **231 passed**; targeted composition/regrade suite passed again after final defensive validation changes (**47 passed**).
- Browser suite: **24 passed**, desktop and mobile, including cached-only controls, no fresh-analysis requests during regrading, failed-regrade retention, presidential versus commenter treatment and unresolved-risk presentation.
- Frontend production build/type check passed; strict OpenSpec validation passed.
- The supervised local API restarted gracefully and the frontend/API/proxy remain ready. Production, Kali, tunnels and credentials were not changed.

Limitations: numerical weights are product policy, not calibrated probabilities. Exact normalized duplicate text is suppressed, but semantic overlap may remain. Unknown attribution receives no influence uplift, actual audience size is unmeasured, and the role profile is verified only through 2026-11-26. Existing extraction gaps, erroneous saved judgments, contradictory evidence and unexamined claims cannot be resolved by arithmetic regrading. Critical derived severity requires an already-critical direct-content assessment; this migration does not newly infer grave institutional/public-health consequences from old records.

Ignored local evidence: `data/regrades/before-impact-v2.sqlite3`, `before-impact-v2.json`, `impact-v2.json`, `impact-v2-reuse.json`, `api-verification.json`, `live-desktop.png`, `live-mobile.png` and `build.log`.
