## Purpose

The archive requires an independent editorial decision before readers can access a newly assessed card or a revised assessment.

## ADDED Requirements

### Requirement: Independent final card review
The system SHALL require GPT-6.2 Sol in fast mode to assess each model-produced card against its original item and supporting evidence before a new review or research revision is published.

#### Scenario: A previous model misattributes a statement
- **WHEN** a reviewer identifies text quoted for criticism as the basis for a threat finding
- **THEN** it can correct the finding, score and related card text before publication.

#### Scenario: The reviewer needs more evidence
- **WHEN** the supplied source passages cannot settle a material omission
- **THEN** the reviewer can request targeted retrieval and use the returned passages to revise the card. Citations must resolve to retrieved evidence.

### Requirement: Durable publication
A finalized assessment SHALL record the final reviewer and retain the last published version if the new assessment fails validation or the reviewer is unavailable.

#### Scenario: A retry follows a provider failure
- **WHEN** a worker resumes after upstream analysis has already succeeded
- **THEN** it can reuse the private draft without serving it as a reviewed card.

#### Scenario: A reader reopens a completed card
- **WHEN** a stored card is read or its deterministic grade is recalculated
- **THEN** the application uses the saved evidence without requesting another model review.
