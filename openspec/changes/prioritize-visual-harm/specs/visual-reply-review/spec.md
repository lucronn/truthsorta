## ADDED Requirements

### Requirement: Prioritize eligible image replies
One existing worker SHALL choose a due image reply ahead of text jobs and SHALL preserve retry deadlines, leases, and completed results.

#### Scenario: There is both image and text work
- **WHEN** a due image reply and text jobs are present
- **THEN** the image worker chooses the image and the other worker continues to prefer posts

### Requirement: Evaluate visual and written evidence together
Vision prompts SHALL assess the attachment when the comment text is empty, evaluate image and captions together, and identify the targeted group only when the observable evidence supports it.

#### Scenario: A degrading meme contains no checkable assertion
- **WHEN** the supplied media contains clear and severe group degradation
- **THEN** the assessment can identify high harm from the image even if the factual assessment finds no checkable claim

### Requirement: Surface completed severe harm
The reader SHALL show the highest completed harm scores first within the existing thread sample and mark reviewed image evidence as such.

#### Scenario: An image reply is higher harm than preceding text
- **WHEN** both replies have completed reviews
- **THEN** the higher-scoring reply appears first and its original media remains accessible
