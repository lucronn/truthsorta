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
- [ ] 4.2 Submit the verified changed files and validation evidence to the existing review PR without merging it.
