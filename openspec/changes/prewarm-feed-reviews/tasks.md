# Tasks

## 1. Resumable prewarming

- [x] 1.1 Implement bounded feed/thread discovery, a locked atomic checkpoint, saved-result lookup, queue backpressure and retry/quota handling; document defaults and verify cache reuse, restart recovery, pagination, partial coverage and limits in offline tests.
- [x] 1.2 Support Truth's observed numeric offset pagination for oldest comments alongside numeric max_id cursors; verify the first 100 comments span five pages, malformed/repeated cursors stop safely, and document live partial-fetch recovery.

## 2. Background controls

- [x] 2.1 Add the .zsh interface and macOS launch-agent start/stop/status controls with safe progress output; document lifecycle and verify configuration plus single-instance behavior in tests.

## 3. Integration

- [x] 3.1 Run backend checks and strict OpenSpec validation, activate the local runner, and record progress, saved-lookup latency and preservation of preexisting results without production deployment.

## 4. Authorized production rollout and review

- [x] 4.1 Prepare a same-origin reader release and insert-only cache migration; verify routing, cache preservation and service configuration with tests and document deployment/rollback.
- [x] 4.2 Deploy the relay, server-side prewarming and Vercel reader; verify public health, cached reviews, passage controls and sustained background progress.
- [ ] 4.3 Submit a TruthSorta-only pull request for review with release evidence and confirm its review-ready status.
