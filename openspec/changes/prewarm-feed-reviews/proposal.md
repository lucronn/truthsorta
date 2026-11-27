# Proposal

## Why

Reviews currently begin when a reader visits a post or opens its comments. A persistent runner can discover and queue missing reviews ahead of visits, letting future readers reuse completed results immediately.

## What Changes

- Add a background runner using the existing feed, candidate, lookup and batch APIs, starting with the newest 100 Trump posts and the earliest 100 comments per post.
- Bootstrap known local post IDs, discover newer posts and backfill the bounded window, skip routine comments, and maintain a durable checkpoint across restarts.
- Bound outstanding submissions, honor retry/quota cooldowns, and never refresh or regrade completed reviews automatically.
- Repair oldest-comment pagination to accept Truth's observed numeric offset cursor, preserving partial coverage and the first-100 bound.
- Provide a `.zsh` start/stop/status/once interface and a macOS launch agent, with safe progress counts and documented coverage/limitations.

## Capabilities

### New Capabilities

- `review-prewarming`: Durable bounded discovery and submission of missing saved reviews before reader visits.

### Modified Capabilities

None. Existing API contracts, grading and workers are reused.

## Impact

Runner module, local automation, offline tests and operations documentation. No production deployment, provider/key changes, forced source refresh or result-cache rewrite. Current local readers benefit from the same API/cache the runner targets; production needs its runner to target the deployed API separately.
