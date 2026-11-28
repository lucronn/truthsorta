## ADDED Requirements

### Requirement: Score materiality and provenance from saved findings
The factuality ranking SHALL assign differing contributions to sourced disputed and mixed claims based on verdict, stakes, matched source passages, and identified linked harm. Minor discrepancies SHALL receive a bounded contribution.

#### Scenario: Two disputed items differ in stakes and evidence
- **WHEN** one saved dispute concerns a minor label and another concerns a public matter with a matched source passage
- **THEN** their risk contributions differ and the breakdown explains which criteria applied

#### Scenario: A claim is unresolved
- **WHEN** the saved verdict is unverified or lacks claim-specific citations
- **THEN** it contributes no falsehood points

### Requirement: The leaderboard uses TruthSorta wording
The factuality leaderboard SHALL present readable editorial labels, including Sorta true for mixed records, and preserve the specific evidence verdicts in the detailed review.

#### Scenario: A review has mixed evidence
- **WHEN** the entry qualifies for the factuality board with a mixed factual record
- **THEN** the card shows Sorta true and the review exposes its original claim verdicts
