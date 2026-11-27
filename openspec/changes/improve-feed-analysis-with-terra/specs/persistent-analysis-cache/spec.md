# Spec Delta

## Purpose

Avoid repeating completed scoring and analysis work by preserving validated results durably and sharing them across requests, endpoints, and relay restarts.

## ADDED Requirements

### Requirement: Completed results are durable without routine expiry
The relay SHALL durably retain every validated successful harm score and brief/analysis result, including deliberate heuristic results. Default requests SHALL reuse matching completed results without time-based expiry or automatic eviction. Process restarts and code synchronization MUST NOT discard the durable cache.

#### Scenario: Score requested after a restart
- **WHEN** a successful score is committed, the relay restarts, and the same scoring input is requested again
- **THEN** the stored score is returned without another provider call

#### Scenario: Older result remains reusable
- **WHEN** a completed result is requested after more than the previous five-minute TTL or after many other scores were added
- **THEN** it remains reusable from durable storage without rescoring

#### Scenario: Analysis result reuse
- **WHEN** the same complete text/image/context analysis input is submitted again
- **THEN** its stored summary, factuality triage, and themes are reused and the response identifies a cache hit

### Requirement: Cache identities represent scoring meaning
Cache identities SHALL distinguish result kind, full semantic input, selected provider/endpoint/model, prompt or rubric revision, and generation/truncation settings. Brief identities SHALL include post metadata, ordered comments, and image identities. Credentials and secrets MUST NOT be part of stored identities.

#### Scenario: Metadata changes
- **WHEN** identical post text is analyzed with different post metadata
- **THEN** the analyses have different cache identities

#### Scenario: Model or rubric changes
- **WHEN** the selected model, reasoning setting, or scoring rules change
- **THEN** a previous result is not reused as a result of the new configuration

#### Scenario: Images change
- **WHEN** analysis changes an image URL or the decoded content of an inline image
- **THEN** it uses a distinct cache identity

#### Scenario: Credentials change without a model change
- **WHEN** only the server credential changes while all scoring inputs and configuration remain the same
- **THEN** existing completed results remain reusable without storing the credential in the cache

### Requirement: Harm results are reused per input across endpoints
Harm scores SHALL be cached individually and reused by `/score`, `/score/batch`, and post/comment scoring. Duplicate text within one batch and overlap between batches SHALL generate at most one normal provider evaluation per uncached identity while preserving every input's output position and identity.

#### Scenario: Overlapping batches
- **WHEN** a first request scores A and B and a second request scores B and C
- **THEN** only C needs new scoring in the second request

#### Scenario: Duplicates in one batch
- **WHEN** a batch contains the same uncached text three times
- **THEN** the provider evaluates that input once and the response still contains three correctly associated items

#### Scenario: Endpoint reuse
- **WHEN** text previously scored through `/score` appears as a comment in a post response
- **THEN** the comment reuses the completed score

### Requirement: Concurrent work is coordinated
Concurrent normal requests sharing the same durable cache SHALL share one active computation per uncached identity across threads and processes. Waiters SHALL reuse its committed result or return a bounded retryable outcome. An abandoned computation SHALL be recoverable without permanently blocking the identity.

#### Scenario: Concurrent workers
- **WHEN** two relay workers request the same uncached identity at the same time
- **THEN** only one active provider computation is started and both requests can consume the committed result

#### Scenario: Owner disappears before committing
- **WHEN** the worker owning an unfinished computation exits and its ownership expires
- **THEN** a later request can recover the work, and an obsolete owner cannot overwrite the recovered result

### Requirement: Failures do not become completed agent results
Missing, invalid, refused, timed-out, or incomplete provider results MUST NOT be stored as successful agent scores. Valid scores in a partially successful batch SHALL be persisted immediately. Heuristic fallback SHALL be stored separately with its true engine and a bounded provider retry delay.

#### Scenario: One chunk fails after another succeeds
- **WHEN** the first batch chunk succeeds and a later chunk fails
- **THEN** the successful scores remain reusable and only unresolved inputs are eligible for a later provider attempt

#### Scenario: Provider omits an item
- **WHEN** the provider omits a requested index
- **THEN** that input receives labeled heuristic fallback rather than a completed zero-harm agent score

#### Scenario: Provider recovers
- **WHEN** an input has only an outage fallback and the retry delay has elapsed
- **THEN** a coordinated provider attempt can replace it with a successful agent result

### Requirement: Explicit refresh preserves completed results on failure
Default requests SHALL use the cache. Existing `use_cache=false` behavior SHALL explicitly request recomputation and require coordination with other refreshes. A failed refresh MUST NOT delete or overwrite the last validated successful result.

#### Scenario: Successful explicit refresh
- **WHEN** a client explicitly disables cache use for an analysis and the new result validates
- **THEN** the returned result is fresh and atomically replaces the stored result for subsequent normal requests

#### Scenario: Failed explicit refresh
- **WHEN** a forced refresh fails
- **THEN** the error is reported and the prior completed result remains available to normal requests

### Requirement: Persistence failure is visible
The service MUST NOT silently treat a temporary memory cache as durable storage. If it cannot safely read or persist the requested result, it SHALL return a secret-safe retryable cache error; it MUST NOT start an uncached billable call when persistence is already known to be unavailable.

#### Scenario: Cache cannot be opened
- **WHEN** the configured cache directory is unwritable
- **THEN** an analysis/scoring request returns `503` with a stable cache error code and makes no provider call

#### Scenario: Completed cache result is available during provider outage
- **WHEN** a normal request matches a readable completed result but the provider is unavailable or its credential is missing
- **THEN** the result is served from cache without contacting the provider
