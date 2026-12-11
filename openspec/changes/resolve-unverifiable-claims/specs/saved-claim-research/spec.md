## Purpose

Resolve previously inconclusive public presidential claims when independent records establish their meaning and scope, while keeping an accurate record of remaining uncertainty.

## ADDED Requirements

### Requirement: Research original unresolved assertions
The service SHALL revisit unresolved factual assertions on published presidential posts, including assertions with previous inconclusive research notes, and reuse authenticated source passages across posts.

#### Scenario: Another review holds the election result
- **WHEN** one claim names a governor-elect and a second speculates about that person's private reaction
- **THEN** the result can support the first claim and the reaction requires its own evidence

#### Scenario: A source search or provider fails
- **WHEN** no usable evidence is available or inference fails temporarily
- **THEN** the worker records that condition separately from any supported, mixed or disputed verdict and retains the published card

### Requirement: Publish only evidence-backed revisions
Each changed factual verdict SHALL cite a passage from the identified source document. Publication SHALL require independent editorial approval of the same observed item and shall preserve its existing reviewed claims and historical revision.

#### Scenario: A result becomes stale
- **WHEN** another publication has superseded the worker's input
- **THEN** the worker cannot overwrite the newer result

### Requirement: Resume bounded parallel research
The worker SHALL record claim identities and outcomes and share source discovery across concurrent workers. Restarting a run SHALL reuse completed findings and staged research.

#### Scenario: Research resumes after interruption
- **WHEN** some claims have completed and others await a provider
- **THEN** completed claims keep their saved results and the outstanding claims remain eligible
