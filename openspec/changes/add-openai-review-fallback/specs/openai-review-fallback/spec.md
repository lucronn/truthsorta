## ADDED Requirements

### Requirement: OpenAI escalates unfinished observed reviews
The relay SHALL use the configured OpenAI model when eligible existing services cannot complete an observed review. It MUST preserve stage reuse, image coverage and result validation.

#### Scenario: Existing services have no capacity
- **WHEN** every eligible existing route for an observed item fails or is unavailable
- **THEN** OpenAI can complete the review within the shared paid budget

#### Scenario: Paid route fails or is unavailable
- **WHEN** escalation cannot complete
- **THEN** the existing retry or terminal response remains available and no fabricated rating is saved

### Requirement: OpenAI checks unresolved claims without replacing completed assessments
The relay SHALL send unresolved assertions for a claim-only check and SHALL require an exact retrieved passage before changing a factual verdict.

#### Scenario: A saved score has one unresolved claim
- **WHEN** a targeted search yields evidence for that assertion
- **THEN** the review adds the new sourced verdict and preserves the content assessment and other claims

#### Scenario: A source or quotation cannot be verified
- **WHEN** a returned source or passage fails validation
- **THEN** the claim stays unresolved

#### Scenario: Paid capacity returns after a saved partial review
- **WHEN** an eligible recent saved review still has unresolved assertions and paid quota becomes available
- **THEN** background work can research the claims while the current saved result remains readable

### Requirement: Bounded paid use
The relay SHALL account for OpenAI requests durably across all review routes. Anonymous and routine requests MUST NOT invoke paid repair. Completed results SHALL be reused.

#### Scenario: Shared budget across fallback paths
- **WHEN** full reviews and claim-only checks use the last available OpenAI request
- **THEN** the relay defers further paid requests until capacity returns

### Requirement: Production reader uses the deployed feed
A default production build SHALL request feed data from the same-origin public facade. Local development SHALL continue to use the Vite proxy.

#### Scenario: Reader opens in production
- **WHEN** a visitor opens the deployed reader with no custom API origin configured
- **THEN** it requests `/feed` and renders the returned posts

#### Scenario: Truth Social cannot serve a page
- **WHEN** upstream retrieval fails and the relay has a saved page for the requested cursor
- **THEN** the facade serves the saved posts and the reader identifies them as cached
