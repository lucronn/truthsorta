# Proposal

## Why
The reader queues each item behind two slow model calls, so even saved reviews can wait behind uncached work. The user wants speed, batching and access to their existing Mercury-3 allowance and billing-disabled Google project.

## What Changes
- Group uncached items into bounded model requests with shared evidence retrieval and independent item validation/commit.
- Return cached assessments immediately and process missing items in a durable background queue with read-only progress polling.
- Support direct Mercury-3 for fast text analysis and Google Flash on the existing billing-disabled project for vision and an explicitly configured alternative. Benchmark before local activation; preserve original saved provenance.
- Keep source evidence, uncertainty rules, per-item cache identities, explicit refresh/regrade, and first-100-comment filtering intact.
- Add timing/request-count checks and desktop/mobile regression coverage.

## Capabilities
### New Capabilities
- `batched-review-processing`: asynchronous, bounded, resumable review batches and immediate saved results.
### Modified Capabilities
None in the main inventory. This extends the completed free-grounded-reviews change without invalidating its per-item cache.

## Impact
Review provider/settings, new batch/queue modules, FastAPI routes, reader queue/progress, tests, local configuration and docs. No production deployment, Kali restart, secret rotation or bulk regrading. Mercury's service availability/retirement and Google quota limits must remain visible in operational documentation.
