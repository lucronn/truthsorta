# Tasks

## 1. Free provider capacity

- [x] 1.1 Implement configured free vision fallback, quota preflight and compatible stage reuse; verify zero-price routing, shared limits, evidence validation and saved-stage regression tests; document settings.

## 2. Durable recovery

- [x] 2.1 Implement automatic quota waits, legacy failure recovery and post priority; verify retry, restart, read-only polling and completed-cache preservation tests.
- [x] 2.2 Remove per-item global runner pauses and defer capacity waits; verify unrelated review and discovery progress and document runner behavior.

## 3. Reader state

- [x] 3.1 Show automatic capacity waits with bounded item-specific polling; verify browser regressions and the production build.

## 4. Release validation

- [x] 4.1 Run the complete backend and reader suites and strict OpenSpec validation; snapshot and deploy the relay, verify preserved completed results and real pending recovery, then stage and promote the frontend.
- [x] 4.2 Submit the verified changed files and validation evidence to the existing review PR without merging it.

## 5. Third independent free service

- [x] 5.1 Implement Groq free-tier vision fallback with complete-input eligibility, persistent token quotas, usage settlement and upstream cooldown handling; verify regression tests and document configuration.
- [x] 5.2 Obtain and verify the existing account's free-tier access, deploy the configured relay and facade while preserving saved results, and confirm a real review completes through Groq.
- [x] 5.3 Update the existing review PR with tests, deployment evidence and completed OpenSpec tasks without merging it.
