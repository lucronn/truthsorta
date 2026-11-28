## ADDED Requirements

### Requirement: Home shows completed scores
The main feed SHALL display completed scored posts and continue to queue and poll loaded posts in the background.

#### Scenario: Pending items are mixed with finished reviews
- **WHEN** an item is pending or has only a heuristic fallback score
- **THEN** its card stays out of Home until a completed score is available, including a score of zero

#### Scenario: A completed review is being refreshed
- **WHEN** a new check is in progress or fails
- **THEN** the previous completed card remains visible
