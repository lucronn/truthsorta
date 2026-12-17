# Public reader navigation

## Purpose

Help readers discover the review behind each post and return to it through shared links.

## ADDED Requirements

### Requirement: Recognizable reviews

The reader SHALL label its main review action, explain both rating scales on demand, identify the unit behind recap rates and provide a branded link preview.

#### Scenario: Discover a review

- **WHEN** a reader opens a scored post on a phone
- **THEN** the review action has a visible text label and opens the article with its sources.

#### Scenario: Open a shared link

- **WHEN** a reader opens a standalone review and closes it
- **THEN** the document title reflects the current view and keyboard focus returns to the archived item.

### Requirement: Recoverable reading

The reader SHALL preserve earlier results during an archive retry and indicate failed bookmark writes.

#### Scenario: Later page fails

- **WHEN** a reader retries loading older posts
- **THEN** the archive resumes at the failed cursor and earlier posts remain readable.

#### Scenario: Local storage denied

- **WHEN** a reader tries to change bookmarks without writable storage
- **THEN** the reader announces that the change could not be saved.
