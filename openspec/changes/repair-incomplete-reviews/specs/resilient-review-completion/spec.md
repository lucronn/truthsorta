# Spec Delta

## Purpose
Complete substantive content reviews despite partial source outages and recover temporary failures without hiding uncertainty or reprocessing successful results.

## ADDED Requirements

### Requirement: Partial evidence preserves content review
The system SHALL retain successful source retrieval and complete a content-harm assessment when other queries fail. Missing evidence MUST remain an explicit limitation and SHALL NOT establish factual truth or falsehood.

#### Scenario: One source query fails
- **WHEN** one query fails while another returns usable evidence
- **THEN** the review uses the available evidence and discloses incomplete coverage

#### Scenario: No sources can be retrieved
- **WHEN** source retrieval fails but content analysis succeeds
- **THEN** the review exposes content harm with unresolved claims and does not assert external verification

### Requirement: Bounded review recovery
The system SHALL retry recoverable missing reviews within a persisted finite attempt budget, respecting provider cooldowns and existing work ownership.

#### Scenario: Transient failure
- **WHEN** a recoverable attempt fails and retry budget remains
- **THEN** the item reports scheduled recovery and resumes without a source-refresh request

#### Scenario: Exhausted retries
- **WHEN** repeated attempts exhaust the retry budget
- **THEN** the item reports a terminal error and requires an explicit retry

#### Scenario: Persistent Mercury failure with configured Google alternative
- **WHEN** a text review reaches its final attempt after Mercury failures and the approved Google key is configured
- **THEN** that attempt uses Google within its quota and records Google's provenance without extending the attempt budget

### Requirement: Preserve completed results
Repair and retry operations SHALL reuse completed reviews and valid intermediate stages. The reader SHALL preserve results through temporary status-request failures.

#### Scenario: Missing and saved items retried together
- **WHEN** a retry submission includes missing and saved reviews
- **THEN** only missing reviews perform model work and saved provenance remains unchanged

### Requirement: Distinguish assessed content from unresolved facts
The reader SHALL display an available content-harm score even when factual risk remains unresolved, labeling it as content only. Missing assessments SHALL retain an unavailable indicator rather than a fabricated score.

#### Scenario: Zero identified content harm with unverified claims
- **WHEN** a completed content assessment identifies zero points and factual evidence is incomplete
- **THEN** the reader displays the zero as a content score and explicitly states that factual risk remains unresolved

### Requirement: Image claims remain in scope
The system SHALL assess factual assertions and harmful content within supplied images even when the caption is empty.

#### Scenario: Image-only factual post
- **WHEN** a post has no caption but its image contains factual assertions
- **THEN** those assertions are included in review planning and evidentiary uncertainty remains explicit
