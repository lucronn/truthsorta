# Tasks

## 1. Reader data
- [x] 1.1 Add the Trump-only feed route and avatar/media fields; verify author/repost filtering and cursors with offline API tests.
- [x] 1.2 Add bounded chronological comment retrieval before scoring; verify 100-row caps, deduplication, and partial failures, and document both route contracts.

## 2. Sourced reviews
- [x] 2.1 Implement strict source-review models and Responses web search with image harm; verify actual citation provenance, opinion outcomes, failures, and compatible request controls using mocked provider tests.
- [x] 2.2 Integrate durable claims, cache identity, existing text-harm reuse, failure backoff and relay routing; verify repeat/restart/concurrent reuse and failed-check behavior, and document review semantics.

## 3. Reader interface
- [x] 3.1 Create the React/TypeScript frontend with reference assets, responsive layout, feed loading, media, search, bookmarks and pagination; verify a production build and desktop/mobile browser rendering, and document local startup.
- [x] 3.2 Add deduplicated progressive reviews and expandable first-100 comment threads; verify browser fixtures cover queue concurrency, accurate per-item associations, progress, failure/retry and partial coverage.
- [x] 3.3 Implement harm meters, hover previews and accessible click/tap/keyboard detail dialogs with explanations and citations; verify focus, Escape, source links and mobile interaction in browser tests.
- [x] 3.4 Fix the cramped original-post section in review dialogs: allow full text to grow, use available viewport height with one scrolling review body and persistent controls, document the behavior, and verify long-post desktop/mobile and short-viewport rendering with browser checks and screenshots.
- [x] 3.5 Restore the stopped local preview with supervised API/frontend services that outlive command sessions, add documented start/stop/restart/status controls, and verify proxy readiness, browser rendering, repeated startup and recovery after a process exits without touching production or other listeners.
- [x] 3.6 Rename the reader TruthSorta with dry, skeptical branding across its wordmark, icon, browser metadata, app labels, introductory/about copy and documentation; preserve evidence-focused assessment text and source attribution, and verify the build and desktop/mobile presentation using offline data.

## 4. Integrated acceptance
- [x] 4.1 Run the complete offline Python suite, frontend checks and browser tests, inspect desktop/mobile screenshots, and validate the OpenSpec change strictly.
- [x] 4.2 Inspect the scoped implementation for credentials, fabricated live data and unwanted deployment changes; provide a runnable local preview and report validation and remaining production rollout.
