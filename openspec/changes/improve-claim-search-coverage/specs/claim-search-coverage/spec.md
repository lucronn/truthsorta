## ADDED Requirements

### Requirement: Dedicated searches for extracted factual claims
Single and batch reviews SHALL include a dedicated evidence query for each extracted assertion and SHALL share their source budget across queries. Retrieved passages MUST substantiate any factual verdict.

#### Scenario: More claims than planned searches
- **WHEN** a plan extracts seven assertions and its four planned queries omit a construction date
- **THEN** the evidence stage searches for the construction date and gives its results a share of the source budget

#### Scenario: A shortened source contains a decisive passage
- **WHEN** an evidence document must be shortened
- **THEN** the system prioritizes passages that respond to the search or reviewed claims

#### Scenario: Source discovery fails
- **WHEN** search or page retrieval yields no evidence for a claim
- **THEN** the claim remains unverified unless other retrieved evidence establishes a verdict

### Requirement: Follow-up for unresolved presidential assertions
The system SHALL run a distinct source-oriented search before finalizing an unresolved presidential claim from the observed feed. It SHALL preserve the search outcome individually. A verdict of contradiction MUST cite a retrieved passage that directly addresses the assertion.

#### Scenario: Official record contradicts a presidential assertion
- **WHEN** the follow-up finds an applicable passage establishing a different fact
- **THEN** the review publishes a contradicted verdict with the source and passage

#### Scenario: Follow-up finds inconclusive sources
- **WHEN** the retrieved sources are assessed and cannot settle the assertion
- **THEN** the review shows that the evidence is inconclusive and gives the reader the follow-up query

#### Scenario: A dependency prevents completion
- **WHEN** a provider, source, or time limit prevents the follow-up from settling or exhausting its available evidence
- **THEN** the reader sees that research is incomplete, and the system makes no unsupported change to the factual verdict
