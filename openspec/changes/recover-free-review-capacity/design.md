# Design

## Context

See proposal.md for the observed failures. The deployed review route uses Mercury for text and Gemini for images. An existing OpenRouter key is configured and validated as free tier. Final review aliases already survive provider changes; stage keys include provider and model. The runner currently turns an individual quota error into a global pause.

## Goals / Non-Goals

Keep the existing HTTP/1.1 relay and evidence validation. Do not raise unverified provider limits, enable paid routes, rotate keys, or invalidate saved results. Text batching remains unchanged.

## Decisions

- Use the existing Google route first and explicitly allowed `nvidia/nemotron-3.5-super-vl:free` second for vision. OpenRouter requests retain zero maximum prices for all token, request, and image charges. Its shared counter has a separate conservative 50-call daily allowance, independent of Mercury configuration.
- Check persistent quota availability before downloading images. Reserve each actual call transactionally; a preflight never substitutes for reservation. Choose the earliest quota reset when both services are unavailable.
- Search compatible cached plan keys for the same item and schema before creating a plan. A fallback receives the original images and checks the same evidence passages. Final records keep the actual synthesizing provider.
- Represent rate and quota limits as pending `rate_wait` and `quota_wait` phases, refunding the failure attempt. Recover old terminal quota errors only from a worker migration, leaving read-only lookups unchanged. Preserve provider cooldowns and completed stage records.
- Prioritize eligible post work in the durable queue. The runner treats quota waits as deferred items outside its active-work slots. Remove the legacy item-induced global pause while retaining API transport backoff. Reader polls for deferred items are capped at one minute and ordinary jobs can continue polling normally.

## Risks / Trade-offs

- Free capacity is finite and availability varies → show a truthful pending state, keep reset times, and never silently substitute a zero score.
- Two providers can spend more time on one request → limit vision fallback to two configured services within the existing work deadline.
- Free models can return invalid data → preserve schema, image coverage, evidence ID, quotation, and harm validation; ordinary failures still have bounded retries.
- Recovery could affect existing data → snapshot and fingerprint completed rows before deployment, migrate only unfinished quota errors, and verify fingerprints afterward.

## Migration Plan

Run offline backend and reader regression tests. Back up the relay database and runner checkpoint, deploy the explicit changed-file list, restart the existing services, and verify old reviews are intact while pending posts recover. Build and stage the existing Vercel project, validate it, then promote. Update the existing review PR. Rollback restores prior code; schema changes are additive or unnecessary and completed review rows remain compatible.
