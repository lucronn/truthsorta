## ADDED Requirements

### Requirement: A Trump post has a brief evidence report

The reader SHALL show a “The Actual Truth” report for each Trump post. The report SHALL separate cited findings about factual claims from interpretation of the post's rhetoric and reuse the existing saved review.

#### Scenario: A review contains cited and unresolved claims

- **WHEN** a saved review establishes some claims and leaves others unresolved
- **THEN** the report displays up to two grounded conclusions with their source links
- **AND** it identifies the evidence gap without presenting unresolved claims as established

#### Scenario: A review identifies a rhetorical tactic

- **WHEN** a saved finding identifies a tactic in the original text or an assessed attachment
- **THEN** the report describes that tactic in a separately labeled section

#### Scenario: No sourced conclusion is available

- **WHEN** the saved review identifies no checkable claim, has insufficient evidence, or is unavailable
- **THEN** the report communicates the applicable status without adding an unsupported factual conclusion

#### Scenario: A reader conceals the review in Guess the Score

- **WHEN** a post's saved review is concealed
- **THEN** the report becomes visible when the reader reveals the review

#### Scenario: A long report appears on desktop

- **WHEN** the desktop post uses the two-column reader layout
- **THEN** the report appears in the annotation column to the right of the original post and shows its lead sourced finding and rhetoric
- **AND** the full post review retains the additional finding and original wording
