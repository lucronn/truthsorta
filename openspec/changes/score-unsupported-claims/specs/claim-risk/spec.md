## ADDED Requirements

### Requirement: Unsupported claim risk

The service SHALL grade each unsupported assertion and retain the source verdict and research state. The service SHALL count duplicate statements once toward the weighted score.

#### Scenario: A presidential assertion still lacks support after research

- **WHEN** a presidential post makes an attributable factual assertion, the source review examined documents and extended research where configured found an insufficient record
- **THEN** the editorial rating SHALL be Lie with a base of 20 points and the underlying evidence verdict SHALL remain unverifiable

#### Scenario: Coverage is incomplete or the claim belongs to a reply

- **WHEN** the stronger editorial rating does not apply
- **THEN** the base SHALL be 5 points or 10 after a completed inconclusive source check with documents
- **AND** a saved grade SHALL keep its original research eligibility

### Requirement: Concise review

The reader SHALL show the grade beside the claim, reserve research details for disclosure, and render a single list of sources.

#### Scenario: A reader opens a review

- **WHEN** the article contains one assertion
- **THEN** the article SHALL show its risk rating once, with the evidence finding available in Review details and the bibliography at the bottom

### Requirement: Regrade saved reviews

The archive tool SHALL verify every current item binding that has an unsupported claim or a presidential post using only saved inputs.

#### Scenario: A regrade is repeated

- **WHEN** the archive has a matching durable grade
- **THEN** the tool SHALL verify it against a fresh calculation without rewriting source reviews or requesting model work
