## ADDED Requirements

### Requirement: Ranked card is usable in a node screenshot
The Hall of Claims SHALL render each ranked item in an identifiable HTML article with attributed original wording, a single harm score, applicable claim counts, and a compact Scripture comparison. The summary SHALL display one verified verse excerpt when available and use a satirical judgment label derived from the saved comparison.

#### Scenario: A post or comment is longer than the standard preview
- **WHEN** a feed, thread, saved, archive or ranked item contains several paragraphs or a long evidence span
- **THEN** the card displays the full original wording as body text with interactive highlights on first render
- **AND** the review notes are visually distinct from the original wording, with the color key and ranking context available through their disclosure

#### Scenario: A ranked comment disputes five benefit claims
- **WHEN** the comment has five saved Ephesians 4:25 comparisons
- **THEN** the summary has at most one scripture quotation and the individual comparisons remain available in the full review

#### Scenario: A severe call for violence conflicts with the teaching
- **WHEN** the saved comparison is in tension and the content assessment is high or critical
- **THEN** the card shows Judgment: HELL and can link the saved violence comparison to a verbatim Luke 6 excerpt

#### Scenario: A reader opens the saved evidence
- **WHEN** a reader opens the saved review
- **THEN** the original wording, highlights, attachments, individual observations, and sources remain accessible

#### Scenario: The saved finding identifies specific groups
- **WHEN** identified findings name the people or groups targeted
- **THEN** the card shows the targets in its summary and preserves their details in the disclosure
