## ADDED Requirements

### Requirement: Weekly recap from saved reviews
The archive SHALL summarize the latest eight observed UTC calendar weeks using only saved Trump posts, with observed and reviewed counts, mean reviewed harm, repeated topics and uppercase words.

#### Scenario: A week has no completed scores
- **WHEN** posts were observed but no complete score is available
- **THEN** the recap shows coverage and leaves the average unavailable

### Requirement: Editorial tags in the Hall of Claims
The Hall of Claims SHALL offer browsable tags based on saved post content and the recurring-claim index.

#### Scenario: A tag is selected
- **WHEN** a reader filters a post ranking by a tag
- **THEN** only matching entries within the ranked set appear with their original ranks

### Requirement: Earlier claim links in the post margin
The reader SHALL link to an earlier saved post for a high-confidence repeated assertion or its explicit negation, label close wording as a related assertion, and describe opposing cited verdicts when present.

#### Scenario: A reader follows a callback
- **WHEN** a linked earlier post is outside the loaded feed
- **THEN** its saved post and complete review open without ingesting or scoring it again

### Requirement: Recap reports meaningful recurring words

The weekly recap SHALL show the most frequent repeated names, political terms, and distinctive labels across saved original Trump posts with text in its eight-week window. It SHALL group case and possessive variants, count actual text mentions, and omit links, handles, common filler, and unrelated items. Counts SHALL be available for observed posts regardless of review status.

#### Scenario: Repeated terms in mixed-case posts

- **WHEN** the text repeats “Illegals”, “DUMOCRATS”, “radicals” and “Biden” alongside common words
- **THEN** the recap counts the meaningful terms case-insensitively and excludes filler such as “the”, “they” and “this”

#### Scenario: A comment repeats a popular term

- **WHEN** a term appears in a reply, citation, or model-generated explanation
- **THEN** it does not contribute to the word count of the original posts
