## Purpose

Let readers understand how sourced factuality affects harm while preserving saved assessments and distinguishing uncertainty from falsehood.

## ADDED Requirements

### Requirement: Evidence-based cumulative contribution
The review SHALL derive information risk from individually cited disputed (30 points) and mixed (20 points) claims, deduplicate normalized exact claim text, sort strongest first and apply diminishing weights 1, 1/2, 1/4 and so on with half-up rounding. All eligible claim references and the contribution breakdown SHALL be disclosed. An overall verdict SHALL not erase individually evidenced claims. Supported, opinion, satire, unverifiable and uncited claims SHALL add no falsehood penalty.

#### Scenario: Multiple distinct mixed claims
- **WHEN** four distinct cited claims have mixed verdicts
- **THEN** their cumulative contribution is 38 points rather than a single flat contribution

#### Scenario: Repeated identical claims
- **WHEN** the same normalized claim is listed several times
- **THEN** it contributes once using its strongest eligible verdict

#### Scenario: Uncertainty remains visible
- **WHEN** saved claims are unverifiable or review coverage is incomplete
- **THEN** the response identifies an evidence gap, retains the original verdicts and does not present zero assessed risk as established low harm

### Requirement: Authority affects evidenced risk
A post attributed to the President within the documented role period SHALL receive a separate 50% adjustment on evidenced content plus information risk. Unknown attribution and dates outside the documented period SHALL receive no adjustment. Actual audience size SHALL remain unknown without measured evidence. A zero-risk baseline SHALL receive no adjustment.

#### Scenario: Presidential post with multiple mixed claims
- **WHEN** an eligible presidential post has zero direct-content risk and four distinct cited mixed claims
- **THEN** the score is 57 with information risk 38 and authority adjustment 19, and the UI explains the attributed role and unmeasured actual reach

#### Scenario: Comment under a presidential post
- **WHEN** an ordinary commenter replies to a presidential post
- **THEN** the parent author's office does not amplify that comment's score

### Requirement: Critical severity requires existing severity evidence
Critical derived scores SHALL require an already-critical direct-content assessment. Otherwise the derived ceiling SHALL be 69. The calculation SHALL never reduce an original content score.

#### Scenario: Office and quantity alone
- **WHEN** authority and cumulative factuality would push a noncritical content assessment above 69
- **THEN** the result stays at 69 and explains that saved evidence has not established critical severity

### Requirement: Preserve content severity
Combined harm SHALL obey the applicable evidence-based ceiling, never reduce the content score or severity, and disclose requested and applied information and authority contributions. A positive adjustment SHALL promote severity using thresholds of 10 low, 25 medium, 45 high, and 70 critical, preserving any higher content severity. The same rule SHALL apply to text and image assessments.

#### Scenario: High content harm with supported facts
- **WHEN** a supported claim accompanies a high harm threat
- **THEN** the original content score and severity are preserved

#### Scenario: Score cap
- **WHEN** content harm is 95 and factuality contributes 30
- **THEN** combined harm is 100 and the applied adjustment is 5

### Requirement: Durable reuse of component and combined scores
Successful combined assessments SHALL be saved without routine expiry and reused across restarts. Existing content and factuality results SHALL remain reusable without provider calls. A changed scoring policy or refreshed evidence SHALL produce a corresponding derived result without forcing unchanged components to be assessed again. Incomplete assessments SHALL not be saved as completed combined scores.

#### Scenario: Existing saved assessments
- **WHEN** both component assessments exist before this change
- **THEN** the combined score is derived and saved without any provider call

#### Scenario: Policy changes
- **WHEN** the composition policy version changes
- **THEN** only the derived result needs recalculation

### Requirement: Explain combined scores throughout the reader
Every post and comment meter SHALL use combined harm after review. Hover and click or tap details SHALL identify content harm, factuality adjustment, combined score, and the supporting claim evidence. Pending or failed fact checks SHALL label a content score as provisional. A failed explicit recheck SHALL retain a previous complete assessment and its matching score breakdown with a visible failure notice.

#### Scenario: Hover and tap
- **WHEN** a reader hovers over or opens an assessed item's meter
- **THEN** its breakdown and factuality explanation are available, with citations in the full detail view

#### Scenario: Failed recheck
- **WHEN** a saved combined assessment exists and an explicit recheck fails
- **THEN** the saved harm, fact check, and breakdown remain together with an error notice

### Requirement: Cached-only regrades never refresh evidence
A cached-only regrade SHALL reuse the stored source review and its original check date, modifying only derived grading results. Missing or incompatible saved evidence SHALL produce an explicit unavailable result without provider, search, image-analysis or Truth requests. Prior saved assessments SHALL remain visible if regrading fails.

#### Scenario: Cache miss during regrade
- **WHEN** a caller requests a cached-only regrade for an input with no compatible saved source review
- **THEN** no external analysis is performed and the caller is told that saved evidence is unavailable
