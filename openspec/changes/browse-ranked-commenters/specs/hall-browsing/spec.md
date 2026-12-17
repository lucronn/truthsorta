# Hall browsing

## Purpose

Readers can continue through ranked commenters while keeping their place in the saved archive.

## ADDED Requirements

### Requirement: Continue through ranked commenters
The Hall SHALL order accounts by their highest scoring reply and return at most twenty ranked accounts per page. The reader SHALL allow requests for further pages while a continuation exists.

#### Scenario: Continue and open a review
- **WHEN** a reader loads another page of commenters
- **THEN** the reader retains earlier cards, appends distinct accounts with continuous ranks, and can jump to the new cards and open their reviews.

#### Scenario: Recover from a failed request
- **WHEN** a later page fails
- **THEN** existing cards stay readable with an option to retry or refresh the order if ranks changed.

#### Scenario: Reach the end
- **WHEN** the reader reaches the final page
- **THEN** the list displays the loaded total and removes the continuation control.

### Requirement: Compact header and consistent layout
The reader SHALL present the wordmark independently of feed counts and maintain readable spacing for shared controls and cards at mobile and desktop sizes.

#### Scenario: Load feed
- **WHEN** a batch of posts finishes loading
- **THEN** the reader announces the count to assistive technology while keeping the visible header clear of batch counts.
