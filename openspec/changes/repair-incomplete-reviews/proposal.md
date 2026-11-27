# Proposal

## Why
Three current observed posts failed with invalid model output or unavailable evidence. A single failed query discards usable evidence and prevents content scoring. Transient failures remain unavailable indefinitely in the browser until manual retry.

## What Changes
- Retain usable evidence when individual queries fail and complete content-harm review with explicit unverified claims when no evidence is available.
- Diagnose and repair invalid planning/synthesis output with bounded retries, preserving strict evidence validation and original item attribution, including image-only posts.
- Expose bounded automatic recovery and route manual missing-review retries through the durable batch queue without refreshing completed reviews.
- Recover currently failed observed items only; preserve successful cache rows and genuine uncertainty states.

## Capabilities
### New Capabilities
- `resilient-review-completion`: partial-source review completion and bounded recovery of missing assessments.
### Modified Capabilities
None in the main specification inventory.

## Impact
Independent evidence review, queue/retry state, reader failure controls, regression fixtures and local preview. Existing source-backed results and provenance are preserved. No production deployment, secret rotation or broad rescoring.
