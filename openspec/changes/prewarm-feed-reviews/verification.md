# Verification — November 27, 2026

The macOS launch agent `local.truthsorta.warm-reviews` is running against
`http://127.0.0.1:18787`. It resumes from its private checkpoint and at login.
Production/Kali, provider settings, keys and completed results were not changed.
The local API was gracefully reloaded for the comment-pagination repair.

## Checks

- Backend regression suite: **342 passed**. One existing Starlette/httpx
  deprecation warning remains.
- Runner tests cover cache reuse, restart after accepted submission, advancing
  wall-clock timestamps, backpressure, 100-candidate bounds, seeded history,
  repeated cursors, partial coverage, quota delays, retry exhaustion, edited
  content, API outage, secret-safe errors, atomic private checkpoints, origin
  binding, singleton locking and launchd lifecycle/restart behavior.
- Comment ingestion tests cover numeric offsets through five fixture pages,
  malformed/ambiguous offsets, backwards/repeated cursors and retained partials.
- Strict validation passed for `prewarm-feed-reviews` and
  `highlight-reviewed-passages`; the `.zsh` wrapper passed syntax checking.
- Live start, idempotent start, restart and status controls worked. An initial
  launchd teardown race was repaired with bounded bootstrap retry and covered by
  a regression test.

## Live evidence

Ignored evidence lives under `data/warm-runner-check/`.

- Initial local bootstrap found **86 observed posts**, immediately reused **54**
  saved reviews and honored earlier provider rate-limit/response errors.
- The worker subsequently completed new post and comment reviews. At the
  recorded checkpoint, **74 reviews were ready** (59 posts, 15 comments), with
  62 pending, 94 newly observed and three old response errors waiting for retry.
  Four thread samples had fetched 159 comments and excluded 12 routine replies.
  Processing continues; this is a progress snapshot, not a completed backfill.
- Live source inspection found oldest-comment next links use numeric `offset`.
  Before the repair, samples stopped after about 20 comments. After reloading
  the local API, the same thread fetched **100 comments over six source pages**,
  selected 95 and skipped five routine replies. Coverage correctly stopped at
  `comment_limit`. The runner also independently completed a 100-comment sample;
  earlier partial samples retain scheduled retries.
- Requesting 20 raw feed statuses returned 17 Trump posts plus a next cursor.
  The runner now uses 20-row feed requests to avoid treating Truth's page-size
  cap as the end of history. The recent-post target remains 100.
- Three saved-review lookups returned HTTP 200 / done in **80.9, 33.7 and 64.3 ms**.
- All **529 preexisting result payloads, generations and completion timestamps**
  had identical fingerprints after activation. There were 618 result rows at
  verification (89 additions, including component results); none of the
  preexisting records was replaced or removed.

## Operational limits

The service warms this local cache, uses existing provider quotas and keeps at
most 64 outstanding runner jobs. It runs while this Mac and the API are available.
It does not claim all 100 posts or all requested comment samples are complete
yet. Source fetching, images and unprocessed/new items can still take time.
Successful saved reviews remain reusable regardless of runner lifecycle.
