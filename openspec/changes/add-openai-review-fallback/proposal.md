## Why

Some observed feed items still lack a review after a provider failure. Others have a reusable harm score and unresolved factual claims after source research.

## What Changes

- Use the configured OpenAI model after eligible existing services cannot complete an observed review.
- Send unresolved claims for a targeted OpenAI web search and verify proposed quotations against the public source.
- Bound paid use, cache the result and preserve conclusive saved assessments.
- Repair the reader API path and serve previously fetched posts when Truth Social is unavailable.

## Capabilities

- `openai-review-fallback`: Bounded fallback for unfinished and unresolved observed reviews.

## Impact

The relay adds an opt-in OpenAI route, durable request limits and optional fallback provenance. The free routing settings and the reader contract remain compatible.
