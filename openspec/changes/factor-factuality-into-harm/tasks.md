# Tasks

## 1. Backend composition

- [x] 1.1 Implement versioned factuality composition and response metadata with evidence, severity, cap, and provisional-state unit tests; verify the focused tests pass.
- [x] 1.2 Integrate durable composition into `/review`, document the API semantics, and verify existing-cache backfill, policy changes, image reviews, concurrency, refreshes, and failure behavior without extra provider calls.

## 2. Reader presentation

- [x] 2.1 Show combined meters and accessible component explanations on hover and tap; preserve matching saved assessments on failed refresh; update reader documentation and verify desktop/mobile browser tests.

## 3. Integration verification

- [x] 3.1 Run full offline Python and browser suites, production frontend build, strict OpenSpec validation, paid-cache identity comparison, and local preview inspection; verify no deployment or credential changes.

## 4. Regrade saved evidence for cumulative and presidential impact

- [x] 4.1 Implement a versioned deterministic regrade over existing sourced claims: bounded diminishing contributions from distinct disputed/mixed claims, explicit date-scoped presidential authority/potential-reach context, an evidence-gap state for unresolved claims, and an evidence requirement for critical severity. Preserve paid cache identities and add meaningful calculation, attribution, uncertainty and cache-reuse tests.
- [x] 4.2 Update the reader to explain cumulative factuality, authority adjustment, uncertainty, severity limits and original evidence dates; add a cached-only regrade control, document policy weights and limitations, and verify desktop/mobile behavior and build using offline fixtures.
- [x] 4.3 Regrade compatible saved reviews without model/search/image analysis, preserve original records and check dates, report legacy or missing evidence explicitly, and verify saved results, source fingerprints, local preview readiness and strict OpenSpec validation.
