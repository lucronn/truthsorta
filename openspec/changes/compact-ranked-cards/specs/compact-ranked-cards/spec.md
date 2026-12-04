## ADDED Requirements

### Requirement: Ranked card is usable in a node screenshot
Feed, archive, bookmark, thread and Hall of Claims cards SHALL show the attributed original, one concise factuality verdict, and one harm rating with a severity tier when the review supports a score. Where a verified scripture excerpt exists, the “White Jesus says” section SHALL display a single verbatim quote, its citation and the saved judgement. Extended explanations, metadata, targets and ranking context SHALL be accessible from the item's Review.

#### Scenario: A post or comment is longer than the standard preview
- **WHEN** a feed, thread, saved, archive or ranked item contains several paragraphs or a long evidence span
- **THEN** the card displays the full original wording as body text with interactive highlights on first render
- **AND** the ratings are visually distinct from the original wording and opening a highlighted passage still reveals its evidence

#### Scenario: A ranked comment disputes five benefit claims
- **WHEN** the comment has five saved Ephesians 4:25 comparisons
- **THEN** the summary has at most one scripture quotation and the individual comparisons remain available in the full review

#### Scenario: A severe call for violence conflicts with the teaching
- **WHEN** the saved comparison is in tension and the content assessment is high or critical
- **THEN** the card shows “Judgement: Hell” with the cited Luke 6 excerpt when that is the selected teaching

#### Scenario: A reader opens the saved evidence
- **WHEN** a reader opens the saved review
- **THEN** the original wording, the factual report, attachments, individual observations, claim evidence and sources remain accessible

#### Scenario: The saved finding identifies specific groups
- **WHEN** identified findings name the people or groups targeted
- **THEN** Review identifies the specific people or groups, with their supporting findings

#### Scenario: The same item appears in two Hall categories
- **WHEN** the reader opens Review from a ranked card
- **THEN** “Why it ranked” describes the category and entry they opened, including applicable risk or account sample data
- **AND** a subsequent Review opened from an ordinary card only shows the item's own assessment

#### Scenario: Evidence is limited
- **WHEN** a saved review has no checkable claim, an unsupported score or no quotable scripture
- **THEN** the card uses the applicable factuality or scoring status and omits any teaching for which it cannot quote a verse

### Requirement: Shared page and timeline theme
The reader SHALL follow the system color scheme. The page and the bodies of posts, comments, and Hall entries SHALL share Truth Social's white light-mode background or deep purple dark-mode background. Adjacent entries SHALL be separated by a thin rule. Text, ratings, and interactive evidence SHALL remain legible in both schemes.

#### Scenario: The reader changes system appearance
- **WHEN** the system switches between light and dark while a feed, thread, archive or Hall entry is open
- **THEN** the visible page, navigation, card and any open review follow the new scheme in place
- **AND** the same ratings, evidence and interactions remain available
