# Spec Delta

## Purpose
Keep each observed social item's completed assessment reusable across visits, process restarts, model changes and scoring-policy regrades.

## ADDED Requirements

### Requirement: Item identity preserves completed work
The service SHALL bind completed reviews to observed post/comment IDs and their semantic input. Default requests SHALL reuse saved evidence regardless of current provider settings. The returned review MUST retain its original provenance and check date. Comments MUST have independent identities.

#### Scenario: Model changes after a completed review
- **WHEN** a previously reviewed item is requested with a different configured model
- **THEN** its saved assessment returns without inference or search

### Requirement: Item bindings use observed content
Client-supplied IDs SHALL be validated against locally observed feed items before they can bind a review. Changed content SHALL require an explicit recheck. Failure to validate an item SHALL NOT fetch Truth or start inference.

#### Scenario: Spoofed ID or text
- **WHEN** a client supplies an unseen ID or different text for an observed ID
- **THEN** the request is rejected without poisoning the saved review or consuming model quota

### Requirement: Writes preserve history and coordinate work
Concurrent default requests SHALL share one computation. Explicit refresh SHALL append a review revision and advance the active binding only after validation. Failed refreshes MUST preserve previous reviews. Regrading SHALL use stored evidence without retrieval or inference.

#### Scenario: Refresh fails
- **WHEN** an explicit refresh produces invalid evidence
- **THEN** the previous assessment remains readable and no invalid revision becomes active

### Requirement: Existing evidence migrates without new analysis
Migration SHALL match compatible saved reviews using complete known inputs from local snapshots. Unmatched and incompatible results SHALL remain untouched. The migration MUST NOT perform network work or guess missing identities.

#### Scenario: Import and repeat
- **WHEN** the same saved feed snapshot is imported twice
- **THEN** existing item bindings and source records remain unchanged and no provider work occurs

### Requirement: Saved reviews can be read without initiating work
The service SHALL provide a read-only item review lookup. Missing saved evidence SHALL return an explicit missing state without automatically triggering model work.

#### Scenario: Missing review lookup
- **WHEN** a client requests a saved review for an item with no completed assessment
- **THEN** no search, inference or Truth request is made
