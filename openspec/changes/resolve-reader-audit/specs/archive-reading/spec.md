# Archive reading

## Purpose

Readers can locate saved material, interpret a judgment in its supported scope and share the same evidence someone else can open.

## ADDED Requirements

### Requirement: Reader archive discovery and continuity
The system SHALL search eligible saved text and transcribed wording before pagination. It SHALL retain per-view filters, return navigation and a readable bookmark during temporary outages. Threads and prediction mode SHALL distinguish completed, eligible and unassessed items.

#### Scenario: Find and revisit an older qualifying post
- **WHEN** a reader searches for wording in a post beyond the initial page, opens its review and returns
- **THEN** the match is found without manual pagination and the prior query, filter and reading position are restored

#### Scenario: Recover a saved post
- **WHEN** a reader visits Bookmarks after using Media on Home or during a service outage
- **THEN** the saved text and latest locally available assessment remain accessible with appropriate provenance

### Requirement: Evidence-scoped reading and sharing
The system SHALL scope verdicts to the substantiated proposition, retain complete material qualifications in receipts, maintain source associations without duplicate document listings, pair transcripts with attachments, and open review links at their specific item and section.

#### Scenario: A publication corroborates only the announcement
- **WHEN** the underlying change is unconfirmed in a saved review
- **THEN** both the reader and receipt qualify the verdict and preserve the complete limitation with its source

#### Scenario: Read a saved reply or a selected image
- **WHEN** a reader opens a comment permalink or the transcript on a multi-image card
- **THEN** the correct reply or corresponding image is identified and its details are accessible on touch and keyboard

### Requirement: Concise first reading layer
The system SHALL retain the original wording, primary harm and factuality results, directly relevant scripture, and navigation actions on cards. It SHALL place explanatory descriptors, methodology, duplicated rationales and review metadata in details.

#### Scenario: Scan reviewed text
- **WHEN** a reader scans a timeline or ranking card
- **THEN** the values, material uncertainty and relevant scripture can be read at normal zoom with the complete explanation available on activation
