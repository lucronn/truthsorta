## ADDED Requirements

### Requirement: Use configured OpenAI fallback promptly
On an eligible observed review, the worker SHALL try the configured OpenAI fallback when the free path exhausts capacity. It SHALL preserve cached results, leases and provider cooldowns.

#### Scenario: Free allowance is exhausted and OpenAI is available
- **WHEN** a free provider returns a capacity error
- **THEN** the eligible review tries OpenAI and saves the completed result normally

#### Scenario: OpenAI itself cannot accept a request
- **WHEN** a rate or allowance limit applies to OpenAI
- **THEN** the queue reports an OpenAI retry and respects its deadline
