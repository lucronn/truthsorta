## ADDED Requirements

### Requirement: Main feed emphasizes reviewed items
Home SHALL show only posts with a saved review and numeric harm score and summarize missing reviews without cards.

#### Scenario: A loaded page has pending work
- **WHEN** only some posts have scores
- **THEN** completed scores matching the selected filter, including zero, are visible and one status line summarizes pending or unavailable work

#### Scenario: A media-only review has no substantive annotations
- **WHEN** a reviewed media-only post in Reviewed has no claim, identified harm, or applicable teaching
- **THEN** one badge includes its score and opens the full saved review

### Requirement: Readers can filter posts and read marginal notes
The reader SHALL default to Has Claims and expose Reviewed and High Harm filters with a single feed search and refresh control. Has Claims and High Harm SHALL include paginated matching saved reviews from beyond the latest feed page.

#### Scenario: Recent posts have no reviewed claims
- **WHEN** the first live feed page contains only pending or claim-free posts
- **THEN** the default view uses earlier cached posts with checkable claims
- **AND** Reviewed still includes completed claim-free media

#### Scenario: A saved review describes a photograph
- **WHEN** a saved review verifies what an image depicts or transcribes a label without a checkable assertion
- **THEN** Has Claims excludes the post while Reviewed still shows its score
- **AND** a checkable statement expressed in the caption, headline, or quoted image text remains eligible

#### Scenario: A wide desktop reader opens a post
- **WHEN** the viewport fits the desktop layout
- **THEN** the complete attributed post remains on the left and The Actual Truth report appears alongside it on the right

#### Scenario: Two cited articles have the same publisher
- **WHEN** the saved evidence supplies different article titles at the same domain
- **THEN** the brief displays each title as the link to that article

#### Scenario: A keyboard reader opens and closes the harm review
- **WHEN** a reader opens the harm review from its meter and navigates with Tab or Shift+Tab
- **THEN** focus stays inside the open dialog and returns to the meter on dismissal

### Requirement: Default views prioritize the reviewed material
The reader SHALL keep original wording, scores, substantive findings, and source links prominent. General scoring instructions and secondary explanations SHALL be available on demand without repeating them alongside each item.

#### Scenario: A reader opens a completed review
- **WHEN** a completed review has cited claims
- **THEN** the dialog identifies the item and author, shows its findings, and provides citations beside the claims
- **AND** the complete source list and score calculation are collapsed initially

#### Scenario: A reader reveals an empty poll
- **WHEN** no reader has submitted a guess
- **THEN** the consensus section gives the empty result without displaying five empty distribution bars

### Requirement: Optional score guessing
Readers SHALL be able to conceal scores, factual verdicts, and their visual cues on Home. They can choose one of five harm levels with a slider or reveal without guessing.

#### Scenario: A reader reveals a guess
- **WHEN** the reader reveals the card
- **THEN** the annotations return, a submitted guess is compared with the saved harm level, and the five-level public distribution is visible
- **AND** revealing without guessing does not contribute a vote

#### Scenario: A reader retries or revisits a post
- **WHEN** the same anonymous browser identifier submits another guess for the post
- **THEN** the first guess remains recorded and aggregate totals do not increase

### Requirement: Shareable receipt images
Every feed, saved, archive, thread and ranked post or comment card SHALL offer Share as image. The export SHALL include the full attributed original wording and a source reference. Completed, revealed reviews SHALL include the saved score and applicable factual and teaching findings. Sharing during Guess the Score SHALL preserve the concealment.

#### Scenario: Native file sharing is unavailable
- **WHEN** the browser cannot share the image directly
- **THEN** the image is downloadable without external assets or account access

### Requirement: Social-media screenshot text supports claim highlights
The reader SHALL retain the original screenshot and render a selectable transcript of the visible social-media post when its saved vision review supplies one.

#### Scenario: A readable transcript contains a reviewed claim
- **WHEN** the saved transcript contains a uniquely matched claim
- **THEN** its passage supports the existing highlighting and evidence controls
- **AND** its attribution uses the speaker visible in the screenshot

#### Scenario: Some screenshot text cannot be read
- **WHEN** the saved review marks transcription uncertainty
- **THEN** the reader identifies it and leaves uncertain passages unhighlighted
- **AND** the transcript labels unreadable speaker attribution as unavailable

### Requirement: Harm-ranked cards show the wording used as evidence
The reader SHALL prioritize the strongest identified harm finding whose excerpt matches the original item. The ranked card keeps that wording verbatim and uses the existing passage highlight when possible.

#### Scenario: A long comment opens with unrelated discussion
- **WHEN** the identified harm occurs later in the comment
- **THEN** the ranked comment card displays the complete wording with the matched evidence highlighted in place

#### Scenario: An editorial correction clarifies the speaker of quoted language
- **WHEN** an exact saved comment revision was misread as the commenter's own threat or confession
- **THEN** the reader uses the corrected attribution for displayed reviews and rankings
- **AND** the original cached provider result is kept for provenance
### Requirement: A share image fits its exported content

The reader SHALL size the exported image from the measured text and preserve the review link and footer.

#### Scenario: A long post is shared as an image

- **WHEN** a completed post review identifies an important original passage
- **THEN** the export retains the entire original in reading order at a readable size, using additional images when necessary
- **AND** every page identifies the item and the export includes the source footer and compact saved factual and teaching excerpts
