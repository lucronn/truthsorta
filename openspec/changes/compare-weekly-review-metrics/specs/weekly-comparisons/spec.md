# Weekly comparisons

## Purpose

Readers can compare the same measurements across weeks and follow a number to the original evidence.

## ADDED Requirements

### Requirement: Consistent weekly totals

The recap SHALL calculate weekly and archive breakdowns from eligible saved posts with the same rules for evidence, claim attribution, harm levels and per-post counts.

#### Scenario: Multiple disputed claims on one post

- **WHEN** one post has two disputed claims
- **THEN** it contributes two disputed claims and one post with a dispute in both breakdowns, with a link to a corresponding claim.

#### Scenario: Missing scores

- **WHEN** one week has no scores and another has an average score of zero
- **THEN** the recap displays a gap in the first week and a numeric zero in the second.

### Requirement: Explore trends and evidence

Readers SHALL be able to choose a measurement and a week, see the applicable sample size and distribution, and return to the full archive.

#### Scenario: Compare weeks

- **WHEN** a reader selects a week in a trend
- **THEN** the recap shows the selected week's figures, indicates its dates and provides a change from the previous week when the two measurements cover comparable weeks.

#### Scenario: Count frequent words

- **WHEN** the reader switches the word ranking from mentions to posts
- **THEN** results use the number of distinct text posts containing each term and link to matching examples.
