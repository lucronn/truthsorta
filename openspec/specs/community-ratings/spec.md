# Community harm ratings

## Purpose

Readers can rate the harm in a published post or reply and see how other readers rated the same item.

## Requirements

### Requirement: Rate a published item in one click
The reader SHALL expose four ordered harm choices on published posts and replies and keep the editorial score visible.

#### Scenario: A reader changes their mind
- **WHEN** a browser rates an item and selects a different level later
- **THEN** the count moves between levels, the total stays the same, and the selected level survives reload

#### Scenario: A reader opens a rated card from another view
- **WHEN** the same item appears on another reader surface
- **THEN** the browser sees the same vote and aggregate without entering a game or submitting a prediction
