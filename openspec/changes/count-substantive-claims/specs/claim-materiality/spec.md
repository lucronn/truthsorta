# Claim materiality

## Purpose

Readers can distinguish a consequential fact check from confirmation of an incidental detail.

## ADDED Requirements

### Requirement: Count substantive assertions
The reader SHALL count only substantive assertions in verdict totals, filters, factuality risk and ratings. The review SHALL preserve the original source positions.

#### Scenario: Endorsement with a policy allegation
- **WHEN** an endorsement identifies the candidates and alleges a vote on a tax change
- **THEN** the vote counts, the introduction stays available in the review and the source indices still refer to the correct claims.

#### Scenario: Context only
- **WHEN** a review verifies only routine biographical details
- **THEN** the post contributes zero claims to the recap and does not qualify for Has Claims or a positive factuality rating.

#### Scenario: Public consequences
- **WHEN** a claim reports an election result, voting deadline, expenditure or an allegation that depends on the detail
- **THEN** the reader counts the consequential assertion regardless of the verdict.
