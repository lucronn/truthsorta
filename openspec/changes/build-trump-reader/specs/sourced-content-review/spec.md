# Spec Delta

## Purpose
Give each social post or comment a durable, evidence-linked factuality review and harm explanation without confusing model guesses with verified sources.

## ADDED Requirements

### Requirement: Factual verdicts require retrieved evidence
The review API SHALL search web sources for checkable claims and return a brief, claim explanations, source links, and a check timestamp. Supported/disputed/mixed factual verdicts MUST cite URLs actually returned by the provider's search or citation metadata. Opinion, satire and insufficient-evidence outcomes SHALL remain distinct.

#### Scenario: Invented citation
- **WHEN** a model returns a supporting URL absent from actual search/citation output
- **THEN** the review is rejected and not stored as a successful fact check

#### Scenario: Opinion only
- **WHEN** an item has no checkable factual claims
- **THEN** it can receive an opinion result without claiming that external verification occurred

### Requirement: Images participate in assessment
Supported images SHALL be supplied to the vision model for factuality and image-aware harm assessment. When image assessment fails, the API SHALL not substitute a text-only zero as the item's complete harm score.

#### Scenario: Image-only post
- **WHEN** a post has no text but has supported images
- **THEN** its assessment includes the images and returns image-aware harm details or an explicit unavailable state

### Requirement: Completed reviews remain durable
Successful reviews SHALL reuse the existing durable cache, with identities covering full text, context, images, provider/model, and rubric settings. Normal repeats and concurrent requests SHALL reuse committed work without routine expiry. Cached text harm SHALL reuse existing scoring results.

#### Scenario: Repeated review after restart
- **WHEN** the same complete input is reviewed by a fresh process
- **THEN** its committed harm and sourced factuality result return without new provider calls

### Requirement: Review failures preserve available results
Provider failures, refusal, incomplete output, missing evidence, and invalid schemas SHALL produce explicit safe error states. Failures SHALL use bounded retry backoff and SHALL not overwrite successful cached results. Request validation and relay secret separation SHALL apply to the new routes.

#### Scenario: Fact search fails after harm completes
- **WHEN** a source-check request fails after a text harm score has completed
- **THEN** the harm result remains available and the review identifies the unavailable fact check
