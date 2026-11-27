# Spec Delta

## Purpose
Provide a familiar Truth Social styled reader focused on Trump's public posts, with understandable per-item assessment and bounded comment threads.

## ADDED Requirements

### Requirement: Feed is restricted to Trump
The reader SHALL fetch original posts by realDonaldTrump, preserve post text and media, and paginate without duplicates. It SHALL expose loading, empty, and retryable error states without substituting fabricated live content.

#### Scenario: Mixed upstream authors and reposts
- **WHEN** a page contains other authors or repost wrappers
- **THEN** only Trump's original posts appear and the next cursor still reflects the upstream page

### Requirement: Threads show the earliest hundred comments
Opening a thread SHALL retrieve at most 100 unique comments in chronological order. Counts and partial-coverage reasons SHALL remain visible. Earlier comments SHALL survive a later-page failure.

#### Scenario: More than a hundred comments
- **WHEN** an upstream thread has more than 100 comments
- **THEN** no more than the earliest 100 are returned or reviewed and the reader identifies the limit

#### Scenario: Partial thread
- **WHEN** retrieval fails after an earlier page
- **THEN** the earlier comments remain visible with an incomplete-thread notice

### Requirement: Every loaded item has an assessment state
Each loaded post and comment SHALL display a harm meter and factuality status, progressing through queued, checking, completed, or failed states. Unavailable scores SHALL not appear as zero harm. Checks SHALL run with bounded client concurrency and reuse completed results.

#### Scenario: Review fails
- **WHEN** factuality retrieval fails but a harm result is available
- **THEN** the harm meter remains usable and the fact check shows its failure and retry control

### Requirement: Details support pointer keyboard and touch
Hovering a harm meter SHALL show a compact detail preview. Clicking, keyboard activation, or tapping SHALL open full harm, brief explanation, factuality, citations, and check-date details. Dialogs SHALL support Escape, focus containment, dismissal, and focus restoration.

#### Scenario: Mobile details
- **WHEN** a touch user taps a comment meter
- **THEN** a readable detail sheet opens without relying on hover

#### Scenario: Long original post in a review
- **WHEN** the original post is longer than the visible portion of the review
- **THEN** its full text grows naturally in the review body without a separate capped scrolling quote, the review fits the viewport, and close/recheck controls remain available while the body scrolls

### Requirement: Interface follows the reference layout
The desktop reader SHALL use the archived Truth Social three-column layout, typography, colors, navigation and post styling. Mobile SHALL retain a readable feed without horizontal overflow. The product SHALL identify itself as an independent reader and offer working feed search, bookmarks, and refresh controls.

#### Scenario: Narrow screen
- **WHEN** the reader is viewed at a 390-pixel width
- **THEN** posts, media, meters, comments, and detail sheets fit the viewport and navigation remains usable

### Requirement: Local preview survives command sessions
The local preview SHALL run its matching API and frontend independently of an interactive command session and restart either process after an unexpected exit. It SHALL provide explicit start, stop, restart and readiness controls scoped to its own services, without changing production, secrets, or unrelated listeners.

#### Scenario: Command session ends
- **WHEN** the command that started the preview exits
- **THEN** the frontend and its proxied API remain reachable at the documented local URL

#### Scenario: Preview process exits
- **WHEN** a supervised preview process unexpectedly exits
- **THEN** the supervisor restarts that process without changing the frontend URL or API proxy target

#### Scenario: Repeated start or occupied port
- **WHEN** startup is requested again or an unrelated process occupies a required port
- **THEN** existing preview jobs are reused and unrelated processes are not terminated or replaced

### Requirement: TruthSorta has distinct skeptical branding
The reader SHALL identify itself as TruthSorta in its browser title, wordmark, app labels and introductory/about copy, with a distinct icon and dry, skeptical brand voice. It SHALL preserve explicit independent-reader attribution, original source identity and evidence-focused assessment explanations without adding presumed factual or harm conclusions through branding.

#### Scenario: Reader branding on desktop and mobile
- **WHEN** a reader opens the application or its about panel at desktop or mobile width
- **THEN** TruthSorta is visible and readable, branding fits the viewport, and the application is distinguishable from the Truth Social source platform
