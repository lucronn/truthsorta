# Proposal

## Why

Image reviews have exhausted the application's daily Google allowance while other configured services still have capacity. Temporary rate limits also consumed failure attempts and left reviews unavailable, and one image comment's quota could pause the entire prewarming runner.

## What Changes

- Fall back from Google vision to an existing configured OpenRouter vision model restricted to zero-price routes, retaining per-service quota accounting.
- Add a third independent vision service using Groq Qwen 3.8 on a verified free-tier account, with image and token eligibility checks.
- Reuse completed reviews, planning stages, and evidence instead of starting completed work again.
- Keep quota-limited reviews queued until capacity returns, recover previously stranded quota failures, and prioritize posts over comments.
- Make runner and reader waits specific to the affected items, with bounded polling and a clear automatic-resume state.

## Capabilities

### New Capabilities

- `free-review-capacity`: Free provider selection, durable quota waits, and independent progress when a service is unavailable.

### Modified Capabilities

None. No main specifications have been published in this project yet.

## Impact

Review provider settings, persistent quota accounting, review queue, prewarming runner, reader polling and waiting copy, regression tests, and operational documentation. Existing final review records and service quotas remain intact. Deployment uses the existing relay and Vercel project under the user's standing release authorization.
