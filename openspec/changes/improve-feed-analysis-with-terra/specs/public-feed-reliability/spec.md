# Spec Delta

## Purpose

Keep public feed and scoring responses bounded, correctly attributed, and secret-safe through provider failures, partial upstream results, and relay operation.

## ADDED Requirements

### Requirement: Public inputs have enforceable limits
Public JSON request bodies SHALL be limited to 4 MiB, including when Content-Length is missing. Score strings and analysis comment strings SHALL be limited to 20,000 characters each. Existing collection-count limits SHALL remain enforced. Status IDs and pagination IDs SHALL contain 1–64 decimal digits.

#### Scenario: Overlong batch item
- **WHEN** a batch contains a string longer than 20,000 characters
- **THEN** it is rejected with `422` before scoring or relay forwarding

#### Scenario: Oversized streamed body
- **WHEN** a request without Content-Length exceeds the body limit
- **THEN** it is rejected with `413` before a provider or relay request

#### Scenario: Invalid status identifier
- **WHEN** a status or pagination identifier contains a path delimiter or non-digit character
- **THEN** validation returns `422` without contacting Truth

### Requirement: Every harm result has valid attribution
The service SHALL validate provider harm items for unique expected index, allowed level/category, bounded numeric score, and rationale shape. Each input SHALL receive exactly one result. Missing, duplicate, or invalid items SHALL use labeled heuristic fallback while valid items remain intact.

#### Scenario: Missing and duplicate provider indices
- **WHEN** the provider omits one requested index and returns another index twice
- **THEN** both affected inputs use heuristic fallback, no missing input becomes an agent zero-harm result, and unrelated valid items retain their agent scores

#### Scenario: Invalid score or category
- **WHEN** an item contains a non-finite/out-of-range score, unknown level/category, or invalid rationale
- **THEN** that item is not accepted or cached as a successful agent result

### Requirement: Batch metadata describes actual results
Batch responses SHALL derive engine metadata from their returned results: `agent`, `heuristic`, or `mixed`. They SHALL preserve the existing harm-ranked order and include each item's original `input_index`. Score values SHALL remain within 0–100 and ordinals SHALL match the reported level.

#### Scenario: Provider outage
- **WHEN** all batch results use heuristic fallback even though an agent is configured
- **THEN** the top-level engine is `heuristic`

#### Scenario: Mixed engines
- **WHEN** one input has a valid agent result and another uses fallback
- **THEN** the top-level engine is `mixed` and each item identifies its actual engine and original input index

### Requirement: Comment coverage distinguishes fetched and returned rows
Post/comment responses SHALL retain existing count/error fields and add returned-count and coverage metadata. Upstream reply counts SHALL remain distinct from fetched and filtered counts. Pagination limits, repeated cursors, authentication failures, and later-page errors SHALL be distinguishable from complete retrieval.

#### Scenario: Filtering removes comments
- **WHEN** five comments are fetched but only two meet the requested minimum harm
- **THEN** fetched count is five, returned count is two, and the upstream reply count is preserved even when it is zero

#### Scenario: Later page fails
- **WHEN** an earlier page succeeds and a later page fails
- **THEN** the valid earlier comments remain in the response with partial coverage and a safe failure code

#### Scenario: Cursor repeats
- **WHEN** Truth returns a previously visited next-page cursor
- **THEN** pagination stops without another request for that cursor and identifies incomplete coverage

### Requirement: External work is bounded
Requests SHALL use a shared work budget for pagination, cache waits, and model chunks, plus finite transport timeouts. No new external work SHALL start once the budget is exhausted. Completed scores SHALL remain persisted, available comments SHALL remain usable, and incomplete analysis SHALL not be cached as successful.

#### Scenario: Budget exhausted before another chunk
- **WHEN** the work budget expires after some scoring chunks complete
- **THEN** no new provider chunk is started, completed scores remain available, and unresolved inputs receive documented fallback or a retryable error

#### Scenario: Brief cannot finish
- **WHEN** analysis exceeds its available budget before producing a valid result
- **THEN** the endpoint returns a safe `504` and does not store a successful brief

### Requirement: Errors and raw output preserve secret separation
All public response paths, including `include_raw`, relay JSON, health, and errors, MUST remove credential-shaped fields and omit raw upstream/provider error bodies. Responses MUST NOT expose authorization or cookie headers. Transport and parse failures SHALL produce stable JSON error codes, preserving upstream post-not-found as `404`.

#### Scenario: Nested raw status contains a credential field
- **WHEN** `include_raw=true` returns a fixture containing nested access-token, password, or API-key fields
- **THEN** those fields are absent from the response in both direct and relay modes

#### Scenario: Upstream error is a JSON string or HTML page
- **WHEN** an upstream error contains credential text in a raw string or HTML body
- **THEN** the client receives a bounded JSON error without the raw body

#### Scenario: Relay connection fails
- **WHEN** the facade cannot connect to its configured relay
- **THEN** it returns a stable `502`, or `504` for timeout, with the applicable CORS policy

### Requirement: Relay CORS obeys the configured origin policy
Direct and relay responses, including errors and preflight, SHALL obey the same configured CORS policy. A restricted-origin configuration MUST NOT become wildcard access through an upstream response or deployment header.

#### Scenario: Disallowed origin
- **WHEN** an origin outside the configured allowlist makes a request or preflight
- **THEN** the response does not grant that origin access

### Requirement: Cron refresh reaches the session owner
`GET` and `POST /internal/resignin` SHALL authenticate the configured cron secret before any refresh. In relay mode, an authenticated request SHALL refresh the relay session using server-controlled credentials; a facade without Truth credentials SHALL not attempt local sign-in. Unconfigured cron access SHALL remain disabled.

#### Scenario: Authorized facade cron request
- **WHEN** a valid cron request reaches a relay-only facade
- **THEN** exactly one authorized refresh request is sent to the configured relay and its sanitized status is returned

#### Scenario: Unauthorized cron request
- **WHEN** the secret is missing or incorrect
- **THEN** no relay refresh or Truth sign-in occurs

### Requirement: Session recovery avoids duplicate sign-ins
After an authenticated Truth request receives `401`, it SHALL retry at most once with a recovered session. Concurrent failures of the same session SHALL share the replacement session rather than repeatedly invalidating a newer token.

#### Scenario: Concurrent expired-session requests
- **WHEN** two requests receive `401` for the same old token
- **THEN** one replacement sign-in is sufficient and each request retries no more than once
