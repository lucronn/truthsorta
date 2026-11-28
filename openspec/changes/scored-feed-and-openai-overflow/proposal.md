## Why

Pending cards make the main feed hard to scan. Its queue can still report a long free-provider cooldown when the configured OpenAI fallback has a different capacity or retry state.

## What Changes

- Show main-feed cards only once a completed review has a numeric harm score.
- Send eligible observed reviews to OpenAI promptly when the free path reaches capacity.
- Base future retries on the fallback outcome and keep saved scores visible during a recheck.

## Capabilities

### New Capabilities

- `scored-feed`: Main feed of posts with completed scores.
- `openai-review-overflow`: Configured OpenAI continuation for unrated reviews.

### Modified Capabilities

None in the main specification.

## Impact

Reader filtering, review recovery, provider accounting, and queue state. Existing evidence and finished scores remain on disk.
