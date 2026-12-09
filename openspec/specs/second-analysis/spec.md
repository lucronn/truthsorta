# Second analysis

## Purpose

Readers can inspect an independent critique of an archived review and see which evidence-backed checks will guide future reviewers.

## Requirements

### Requirement: Independently critique saved evidence
A published post or eligible reply SHALL offer a sectioned second analysis based on the current original and the saved first review.

#### Scenario: A reader opens the second analysis
- **WHEN** the reader expands a saved item's second analysis
- **THEN** the service returns or prepares its report, separating review gaps, rhetoric and harm, alternative readings, and reusable checks

#### Scenario: Two readers open an item at once
- **WHEN** a publication has multiple simultaneous requests
- **THEN** one worker owns the analysis and both readers receive the same saved report for that revision

#### Scenario: Research workers are using all available capacity
- **WHEN** a reader requests an analysis during a provider rate limit
- **THEN** the job waits for available capacity without exhausting its retry count or repeating completed reading stages

### Requirement: Apply supported reviewer checks
The service SHALL activate only reviewed, fixed instructions tied to supported findings with evidence, and preserve their provenance.

#### Scenario: Evidence supports a corrective check
- **WHEN** a current critique records a supported finding with a validated check
- **THEN** the service atomically saves the report and makes the check available in future reviewer instructions across restarts

#### Scenario: An alternative interpretation remains possible
- **WHEN** evidence does not establish a proposed coded meaning or harm
- **THEN** readers can see its uncertainty and this interpretation cannot change global reviewer instructions
