# Design

## Context
The current reader issues two sequential model calls per item and queues saved-result lookups behind model work. SQLite already provides durable results, fenced leases and stable item bindings. The latest user instruction selects the existing Mercury allowance and permits billing-disabled Google for images, superseding the older OpenAI-only context.

## Goals / Non-Goals
Goals: promptly expose saved reviews, batch uncached text, preserve per-item evidence validation, resume queued work after restart, and keep image review available.
Non-goals: production deployment, reprocessing existing results, changing the contextual harm rubric, or automatically falling back to paid OpenAI.

## Decisions
- Add Mercury-3 as an explicit direct provider; use low reasoning for review quality. Route image items to configured Google Flash because Mercury-3 is text-only. Bound provider quota and request time independently.
- Submit up to 100 observed IDs per reader request. Return saved results immediately and persist missing jobs. A local background worker claims bounded groups, writes progress, and resumes expired work after restart. Read-only polling cannot trigger inference.
- Batch planning and synthesis for compatible text items, with size limits. Cache successful planning/evidence stages per item. Deduplicate identical retrieval queries within a batch and retain every item's evidence coverage. Validate and commit each item independently; bad or missing output cannot discard valid neighbors.
- Reuse existing result keys and registry bindings, explicit refresh/regrade semantics, source validation and harm composition. Lease ownership fences background completion against retries and synchronous requests.
- Coalesce reader enqueues, display saved results before pending work, and poll progress. Explicit refresh/regrade retain their existing single-item route.

## Risks / Trade-offs
Batching improves throughput but can delay one item behind others; cap group size and text volume. Slow evidence retrieval remains visible as a phase. Persistent errors require a new submit after cooldown rather than unlimited automatic retries. Mercury is scheduled to close December 28, 2026; Google remains configurable. Free Google quota is project-specific and failures must remain explicit.
