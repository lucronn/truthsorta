## Purpose

Expand the historical sample of original presidential posts and explain its harm scores and factual findings to readers.

## ADDED Requirements

### Requirement: Finite historical post intake
The relay SHALL ingest distinct original Trump posts before a recorded boundary and submit them through the standard review pipeline.

#### Scenario: A page consists of reposts or overlaps a previous page
- **WHEN** the feed returns a strictly older cursor
- **THEN** intake advances and only unique, eligible originals count toward the target.

#### Scenario: Intake is interrupted
- **WHEN** the same run resumes
- **THEN** it reuses the checkpoint and durable reviews, without submitting historical replies.

### Requirement: Author-independent term counts
The word and uppercase statistics SHALL omit Trump's name, handle, initials and signature while preserving original post text and meaningful terms.

#### Scenario: A post ends in a formal signature
- **WHEN** the original post contains a sign-off and an issue discussed in the body
- **THEN** the issue can appear in both word rankings and the signature does not contribute terms.

### Requirement: All-archive harm and factuality statistics
The recap SHALL show the size of its archive, the distribution and median of evidence-qualified harm scores, and verdict counts with clear post and claim denominators.

#### Scenario: A post has pending research or no attributable factual claim
- **WHEN** archive statistics are calculated
- **THEN** the observed post counts toward coverage and only eligible completed findings contribute to their respective score and claim distributions.
