## Purpose

The archive backfill gives existing posts and comments the same editorial checks as newly published cards while sharing repeated instructions across requests.

## ADDED Requirements

### Requirement: Independent decisions in shared requests
Existing saved cards SHALL receive individual Sol fast decisions. Multiple cards SHALL share an API request when their text, attachments and response budgets fit.

#### Scenario: Two replies share a parent post
- **WHEN** the runner groups the replies
- **THEN** the request can share the parent text and rubric while preserving each author's words, attachments and source passages.

#### Scenario: One answer is invalid
- **WHEN** a result omits one card or uses another card's evidence
- **THEN** valid neighbors can publish and only the affected card needs further work.

### Requirement: Resumable archive backfill
The runner SHALL reuse the saved input and review, honor a successful Sol receipt, and publish atomically against the matching revision.

#### Scenario: A process restarts
- **WHEN** the archive run resumes
- **THEN** it skips successfully reviewed cards, resumes pending work and reports the remaining count.

#### Scenario: Research or media retrieval is unavailable
- **WHEN** a required input cannot be verified
- **THEN** the previous review stays readable and the runner records the retry without marking the card complete.
