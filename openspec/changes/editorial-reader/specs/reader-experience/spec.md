## ADDED Requirements

### Requirement: Main feed emphasizes reviewed items
Home SHALL show only posts with a saved review and numeric harm score and summarize missing reviews without cards.

#### Scenario: A loaded page has pending work
- **WHEN** only some posts have scores
- **THEN** completed scores including zero are visible and one status line summarizes pending or unavailable work

#### Scenario: A media-only review has no substantive annotations
- **WHEN** a reviewed media-only post has no claim, identified harm, or applicable teaching
- **THEN** one badge includes its score and opens the full saved review

### Requirement: Readers can filter posts and read marginal notes
The reader SHALL expose Reviewed, Has Claims and High Harm filters and a single search and refresh control for the feed.

#### Scenario: A wide desktop reader opens a post
- **WHEN** the viewport fits the desktop layout
- **THEN** the post remains on the left and its harm meter, claim counts, brief and Christian teaching appear alongside it on the right

### Requirement: Optional score guessing
Readers SHALL be able to conceal scores, factual verdicts, and their visual cues for Home cards and reveal each review with an optional integer guess.

#### Scenario: A reader reveals a guess
- **WHEN** the reader reveals the card
- **THEN** the original annotations return and a submitted guess is compared with the saved harm score

### Requirement: Shareable receipt images
Readers SHALL be able to export a PNG for a reviewed post containing its attributed excerpt, harm meter, in-brief summary, available Christian teaching note, and a source reference.

#### Scenario: Native file sharing is unavailable
- **WHEN** the browser cannot share the image directly
- **THEN** the image is downloadable without external assets or account access
