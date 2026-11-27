## Purpose

Prepare saved reviews before reader visits through bounded, resumable discovery that respects completed results and provider limits.

## ADDED Requirements

### Requirement: Bounded advance discovery
The runner SHALL cover a configurable recent-post window, defaulting to 100 Trump posts, and fetch at most the earliest 100 comments per post through existing ingestion. It SHALL reuse known local post IDs and periodically discover new posts. Routine comments SHALL retain the existing exclusion policy.

#### Scenario: Initial backfill and new posts
- **WHEN** the runner starts or the latest feed changes
- **THEN** it discovers missing posts/threads within the configured window and queues their missing substantive reviews without a reader visit

#### Scenario: Partial thread
- **WHEN** a comment fetch ends early or fewer than 100 comments exist
- **THEN** partial coverage stays explicit and the runner schedules a bounded retry or later refresh rather than claiming the sample is complete

#### Scenario: Oldest-comment offset pagination
- **WHEN** Truth supplies a numeric offset in its next-page link
- **THEN** ingestion follows that cursor on the fixed comment endpoint, preserves oldest-first ordering, and stops at the first 100 comments or an explicit partial/error condition

### Requirement: Cache-preserving submission
The runner SHALL check saved status before submitting IDs, reuse the durable queue, and never force source refresh or regrading. Completed results MUST remain unchanged. Edited content and invalid identities MUST remain explicit rather than bypassing the registry.

#### Scenario: Restart after submission
- **WHEN** the runner restarts after the API accepted work but before a local checkpoint
- **THEN** cache/queue lookup recovers progress without duplicate successful processing

### Requirement: Bounded work and recovery
The runner SHALL bound outstanding jobs, honor provider cooldowns, back off on upstream failures, and limit repeated resubmissions of failed jobs. A single local instance SHALL own its durable checkpoint.

#### Scenario: Quota or API outage
- **WHEN** the API reports quota exhaustion, rate limiting or is unavailable
- **THEN** the runner reports the pause/error safely and waits before retrying without increasing provider limits or rotating credentials

### Requirement: Operable persistent service
The runner SHALL offer start, stop, status and single-cycle controls through a shell script, persist progress across restarts, and provide safe counts for queued, ready, failed and partially fetched work. macOS background execution SHALL remain independent of the invoking shell.

#### Scenario: Reader revisits warmed item
- **WHEN** a reader requests an item whose background review completed
- **THEN** the existing API returns that saved review without new model or source work
