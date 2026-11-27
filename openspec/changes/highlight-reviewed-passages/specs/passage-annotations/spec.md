## Purpose

Let readers see which original passages carry reviewed harm or factual concerns and inspect the evidence for just that passage.

## ADDED Requirements

### Requirement: Faithful passage highlighting
The reader SHALL highlight original sentences with aligned saved harm findings or disputed, mixed or unverified claims in all post and comment views. Original characters, whitespace and links MUST remain intact. Missing, ambiguous and image-only evidence MUST NOT be assigned to unrelated text.

#### Scenario: Post and comment coverage
- **WHEN** a completed review has text evidence in a feed, bookmark, ranking or comment
- **THEN** the matching passage has an interactive highlight, including after expanding a long item

#### Scenario: Overlapping evidence
- **WHEN** several findings or claims refer to the same sentence
- **THEN** a single passage control exposes all and only its related findings and claims, without nested controls or duplicated original text

#### Scenario: Adjacent sentences with the same color
- **WHEN** consecutive reviewed sentences have the same concern color
- **THEN** each sentence occupies its own rounded container with a border and spacing, while links within a sentence remain in that sentence's container

#### Scenario: No reliable alignment
- **WHEN** a saved assessment cannot be aligned confidently to the original text or is image-only
- **THEN** it adds no textual highlight and the existing whole-item review remains available

### Requirement: Honest color and severity encoding
Highlights SHALL distinguish harm families and factual concerns using color plus accessible labels. Intensity SHALL increase with recorded assessment severity and disclose its basis. Unverified claims and possible findings MUST remain explicitly uncertain. The reader MUST NOT invent passage scores or treat missing highlights as proof of safety.

#### Scenario: Uncertainty
- **WHEN** a passage contains an unverified claim or possible coded-hate interpretation
- **THEN** its presentation identifies that uncertainty and does not label it as established misinformation or hate

#### Scenario: Severity source
- **WHEN** a saved finding has no individual numerical score
- **THEN** its shading uses the saved content-harm level for the item, and the details explain that no separate passage score exists

### Requirement: Passage-specific disclosure
Hover, keyboard and tap SHALL expose only the selected original passage's findings, claim verdicts, concise explanations and cited sources. The details MUST be readable within desktop and mobile viewports, dismissible with Escape and an explicit control, and keyboard accessible with focus restored after a modal closes.

#### Scenario: Hover and touch
- **WHEN** the reader hovers or activates a highlighted sentence
- **THEN** a hoverable preview or focused dialog opens for that passage, with no unrelated whole-item explanation

#### Scenario: No repeated processing
- **WHEN** a reader opens, dismisses or switches between passage details
- **THEN** saved review data is reused without review requests, source retrieval, score changes or cache writes
