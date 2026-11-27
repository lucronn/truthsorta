# Free review capacity

## Purpose

Keep reviews progressing across configured free services while respecting their quotas and preserving completed analysis.

## ADDED Requirements

### Requirement: Free vision fallback
The service SHALL use an explicitly configured zero-price vision provider when its primary vision service lacks capacity. Each provider's limits and existing evidence and image validation MUST remain enforced.

#### Scenario: Google allowance exhausted
- **WHEN** Google has no capacity and the configured free OpenRouter service has capacity
- **THEN** the image review uses a zero-price route with the original images and evidence validation, recording its provider

#### Scenario: Third independent service
- **WHEN** Google and OpenRouter lack capacity and a configured Groq free-tier account can handle the complete input
- **THEN** Groq reviews the original images and full evidence, with independent request and token accounting and the same validation

#### Scenario: Third service cannot handle the complete input
- **WHEN** an item exceeds the third service's image or token limits
- **THEN** it waits for a compatible service without dropping images, truncating evidence or consuming a call for an ineligible request

#### Scenario: No free capacity remains
- **WHEN** all eligible services are rate limited or exhausted
- **THEN** the review waits until the earliest eligible retry without enabling billing or changing keys

### Requirement: Reuse completed work
The service SHALL preserve completed reviews across provider changes and reuse compatible saved planning and evidence stages during fallback.

#### Scenario: Fallback after planning
- **WHEN** a valid plan is saved before a provider reaches its quota
- **THEN** another eligible provider can finish the review using that plan without another planning call

### Requirement: Durable quota waits
Quota waits SHALL remain pending, survive restarts, and resume automatically without consuming the bounded attempts for invalid responses. Workers SHALL recover legacy terminal quota failures without modifying completed reviews or turning reader lookups into submissions.

#### Scenario: Repeated minute limits
- **WHEN** a review encounters more than three temporary rate limits
- **THEN** it remains pending with a retry delay and can finish when capacity returns

### Requirement: Independent progress and bounded polling
Quota waits for individual items SHALL NOT pause unrelated reviews or feed discovery. Eligible posts SHALL take priority over comments. Readers SHALL see an automatic waiting state and poll waiting items at a bounded interval.

#### Scenario: Image comments waiting
- **WHEN** image comments are waiting for free capacity while text reviews and new posts can proceed
- **THEN** the runner continues eligible work and readers can receive those completed results without repeatedly submitting waiting items
