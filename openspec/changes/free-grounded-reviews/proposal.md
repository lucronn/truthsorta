# Proposal

## Why

TruthSorta needs new cited assessments without paid model calls, while preserving the reviews already paid for. Existing review identities include provider configuration, so changing providers alone would repeat completed work.

## What Changes

- Add an independent evidence pipeline: human fact-check lookup when configured, bounded web search and page retrieval, then an explicitly selected free vision model applying the existing contextual rubric. Keep provenance and distinguish missing evidence from falsity.
- Use an existing free OpenRouter credential with zero-price limits, or the billing-disabled Google project; never silently fall back to paid OpenAI reviews. Preserve the existing OpenAI scoring endpoints.
- Persist per-item review bindings and provider-independent input aliases so rescapes, restarts and provider changes reuse completed work. Import compatible existing reviews from saved feed snapshots without model calls. Preserve explicit refresh and regrade controls, with prior evidence retained.
- Cache conservative no-claim exclusions locally. Inspect substantive insults, coded language and image posts rather than guessing that they have no factual content.
- Add durable quota/backoff controls, safe retrieval, visible pending/unavailable states and regression coverage.

## Capabilities

### New Capabilities
- `free-evidence-review`: independent retrieval, free model reasoning, attribution, quotas and conservative exclusions.
- `item-review-registry`: stable item bindings, immutable review revisions and migration of existing evidence.

### Modified Capabilities
None in the main spec inventory (the project currently has only unarchived change specifications). This change refines the sourced-content-review and persistent-analysis-cache changes: provider provenance remains attached to results, but changing providers does not invalidate a completed item's assessment.

## Impact

Backend review/settings/cache modules, ingestion registration, reader request identifiers and status messages, tests and docs. Local configuration and preview only; no production deployment or Kali restart. Google Search grounding was investigated but is not selected because its result reuse restrictions conflict with the shared permanent cache. Independent search is best-effort and failures remain explicit.
