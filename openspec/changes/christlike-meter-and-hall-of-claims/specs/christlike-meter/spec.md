## ADDED Requirements

### Requirement: Content-level Christ-like meter
Completed reviews SHALL include a versioned, explainable Christ-like score where there is qualifying evidence about compassion, humility, mercy, or care for vulnerable people. The meter MUST apply to the item rather than the author's faith.

#### Scenario: Display a saved post or comment
- **WHEN** a reader views a completed review on a feed, bookmark, ranking or comment card
- **THEN** the meter and its collapsible evidence are available without new inference

#### Scenario: Evidence is insufficient
- **WHEN** the item has no qualifying signal or the assessment is still pending
- **THEN** the meter shows a corresponding unscored state

#### Scenario: Repeated or mixed signals
- **WHEN** an item repeats a signal or expresses opposing signals within a dimension
- **THEN** each direction counts at most once per dimension, with opposing directions canceling
