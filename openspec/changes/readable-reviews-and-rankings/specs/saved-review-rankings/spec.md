## Purpose

Provide evidence-linked rankings across saved reviews without repeating inference or implying exhaustive coverage.

## ADDED Requirements

### Requirement: Separate top twenty post rankings
The system SHALL offer up to twenty Trump posts by sourced factuality risk and separately by combined harm. Rankings SHALL use current-content completed saved reviews, deterministic ordering, explicit metrics and coverage, and no new inference or upstream requests.

#### Scenario: Insufficient evidence
- **WHEN** a reviewed post has only unverified claims
- **THEN** it does not enter the untruthfulness list solely for missing evidence

#### Scenario: Changed or incomplete content
- **WHEN** an item has changed since its saved review or lacks a completed review
- **THEN** it is excluded from the ranked results and the coverage accounts for it

### Requirement: Unique commenter ranking
The system SHALL show up to twenty distinct commenters ordered by their highest combined-harm qualifying comment. Each entry SHALL show the comment beside its username and available profile picture, with a fallback avatar, score, explanation and review details. Only substantive comments with identified harm in observed Trump threads SHALL qualify.

#### Scenario: Repeated author
- **WHEN** an author has several reviewed harmful comments
- **THEN** the author appears once with their highest-scoring comment and a count of qualifying comments, without presenting a personality assessment

### Requirement: Persistent display context
The system SHALL preserve public author and item display metadata during ingestion and reuse existing compatible captures without altering completed reviews.

#### Scenario: Restart and cache read
- **WHEN** a reader requests rankings after a restart
- **THEN** saved identities, text, scores and available avatars remain available without provider calls

### Requirement: Accessible discovery
The reader SHALL provide desktop and mobile ranking navigation, explanations of ordering, empty and error states, refresh of saved rankings, and access to full reviews and source links.

#### Scenario: Fewer than twenty matches
- **WHEN** fewer than twenty qualifying completed reviews exist
- **THEN** the reader shows the actual number and explains the sampled coverage without filling missing places with unsupported findings
