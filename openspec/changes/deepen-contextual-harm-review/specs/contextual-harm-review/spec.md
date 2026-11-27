## Purpose
Identify harmful meaning using contextual evidence while keeping routine replies out of scoring and presenting an honest filtered comment view.

## ADDED Requirements

### Requirement: Routine replies are skipped before scoring
The reader SHALL skip whole-message routine acknowledgments and ordinary slogans without media before any model call. It SHALL not skip unfamiliar short text, threats, coded symbols, added substantive language or attachments merely because they are short or contain a routine phrase.

#### Scenario: Routine reply
- **WHEN** a comment is only “thank you sir” or “MAGA” with ordinary punctuation
- **THEN** it is neither scored nor listed

#### Scenario: Harmful addition
- **WHEN** a comment adds a threat to an acknowledgment or contains an unfamiliar code or image
- **THEN** it remains eligible for review

### Requirement: Contextual findings require evidence
The review SHALL assess the full item and supplied context for overt and coded hate, dog whistles, dehumanization, scapegoating, targeted exclusion, conspiratorial targeting, harassment campaigns and false or misleading claims. Findings SHALL expose evidence, target, explanation, certainty and source links. Ambiguity alone SHALL not establish harm, and the item's author SHALL not inherit harmful claims from quoted or parent content.

#### Scenario: Coded phrase
- **WHEN** a coded-hate interpretation is identified
- **THEN** the finding explains the use in this item and cites retrieved contextual evidence

#### Scenario: Condemnation or benign usage
- **WHEN** a phrase appears as condemnation, reporting, or an ordinary meaning
- **THEN** it is not treated as endorsement solely because the phrase occurs

### Requirement: Intent and coordination are distinguished
Disinformation findings SHALL require evidence of deception as well as cited disputed or mixed claims. Repeated text SHALL be labeled as observation rather than proof of coordination. Campaign findings SHALL distinguish explicit mobilization, observed repetition and externally documented coordination.

#### Scenario: False claim without intent evidence
- **WHEN** sources dispute a claim but intent is unknown
- **THEN** the review can identify misinformation without asserting deliberate disinformation

#### Scenario: Repeated comment
- **WHEN** matching substantive text appears under multiple accounts
- **THEN** bounded examples can inform the review but repetition alone does not establish a coordinated hate campaign

### Requirement: Only completed harmful comments are displayed
The comment list SHALL display only substantive comments with a completed review identifying content harm or a sourced factuality contribution. Pending, skipped, benign, uncertain-only and failed reviews SHALL not appear as harmful comments. Counts SHALL disclose the first-100 retrieval scope, exclusions, progress and failures, with a retry path.

#### Scenario: Review failure
- **WHEN** a candidate's review fails
- **THEN** it is counted as unavailable, can be retried, and is not called harmless or displayed as a confirmed harmful comment

### Requirement: Rich reviews remain durable
Successful reviews and combined scores SHALL persist across restarts and concurrent requests. A changed rubric SHALL use a new identity without deleting old results. Routine navigation SHALL not refresh completed work, and the reader SHALL not perform a separate preliminary paid content score.

#### Scenario: Repeated visit
- **WHEN** the same item, context and rubric are requested again
- **THEN** saved findings and scores return without new provider calls
