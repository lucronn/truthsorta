## Purpose

Help readers distinguish original statements from assessments and understand the evidence quickly.

## ADDED Requirements

### Requirement: Original claim attribution
The reader SHALL prefix quoted original text with `CLAIM:` and SHALL distinguish that text from reviewer paraphrases. Image interpretations SHALL NOT be represented as verified verbatim text.

#### Scenario: Cached paraphrase
- **WHEN** a saved claim paraphrases the original post
- **THEN** the reader shows the relevant original passage when confidently located and separately labels the reviewed assertion; unmatched assertions are explicitly marked as paraphrases with access to the shared original-text viewer, never the full post masquerading as a claim quote

#### Scenario: Adjacent context and wording variations
- **WHEN** a saved paraphrase changes word forms or a source sentence refers back to people in the preceding sentence
- **THEN** matching can use the adjacent context, preserves the exact quoted characters and negation, and offers the preceding context separately when needed

#### Scenario: Ambiguous passage
- **WHEN** several distinct passages fit similarly well or required numbers are absent
- **THEN** the reader avoids inventing a quotation or selecting an arbitrary passage and keeps the original text accessible

#### Scenario: Image-only claim
- **WHEN** the claim comes from an image without verified transcription
- **THEN** the reader labels it as an image interpretation rather than a verbatim quote

### Requirement: Progressive review detail
The reader SHALL show the score, verdict, concise takeaway and claim counts first. Score rationales, calculations, extended findings and limitations SHALL be collapsed by default. Claim quotations, verdicts, source links and essential uncertainty SHALL remain visible. Expanding explanations SHALL NOT trigger new analysis.

#### Scenario: Small screen
- **WHEN** a reader opens a long review on a narrow screen
- **THEN** the takeaway and verdicts are readable, the original text can expand, and all details remain accessible by keyboard and touch without horizontal overflow

#### Scenario: Score shortcut
- **WHEN** a reader selects the score explanation shortcut
- **THEN** the explanation opens before it is brought into view, while other optional sections stay collapsed

#### Scenario: Condensed previews
- **WHEN** a reader hovers a meter or scans a ranked card
- **THEN** the score and factuality remain clear without an expanded explanation or formula, and the full review stays one action away
