# Spec Delta

## Purpose
Show saved TruthSorta assessments immediately while efficiently processing missing reviews in bounded, durable batches.

## ADDED Requirements

### Requirement: Immediate saved results
The reader SHALL receive saved assessments independently of pending provider requests and SHALL preserve their provenance across provider changes.

#### Scenario: Mixed saved and missing content
- **WHEN** a batch contains both saved and missing items
- **THEN** saved results are returned immediately and missing items are reported as pending without reprocessing saved items

### Requirement: Durable bounded processing
The system SHALL persist pending work, resume after process restart, prevent concurrent duplicate review work, and expose progress through read-only polling.

#### Scenario: Restart during processing
- **WHEN** a process stops with unfinished work
- **THEN** a subsequent worker resumes after the prior lease expires and keeps completed results

#### Scenario: Poll during model work
- **WHEN** a client polls progress
- **THEN** polling does not initiate inference or consume model quota

### Requirement: Batched evidence review
The system SHALL group compatible missing items into bounded provider calls, preserve each item's evidence coverage, and validate and save each result independently.

#### Scenario: One invalid item in a batch
- **WHEN** one model result is missing or invalid
- **THEN** valid neighboring results are saved and only affected items report failure

### Requirement: Explicit fast providers
The system SHALL support Mercury-3 text reviews and configured Google image reviews, enforce provider limits, and never silently switch to paid OpenAI.

#### Scenario: Quota exhausted
- **WHEN** a configured provider rejects a request due to quota
- **THEN** pending content shows a recoverable failure without a fabricated zero score or a paid fallback

### Requirement: Reader compatibility
The reader SHALL preserve the first-100-comment limit, routine-content filtering, source citations, factuality-aware harm, and explicit refresh and regrade behavior.

#### Scenario: Revisit reviewed content
- **WHEN** a user revisits previously reviewed content
- **THEN** the reader displays saved assessments with no model calls
