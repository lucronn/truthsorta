# Design

## Context
The FastAPI service already supports text harm, image briefs, permanent SQLite results, process-safe claims, and relay-safe routes. Existing factuality is explicitly model-only. The local `webpack/unpacked` archive contains the current React layout and branding; the app has no frontend. The user authorized building the reader and confirmed source-backed verification.

## Goals / Non-Goals
Build a local runnable reader and the API additions it needs. Preserve existing routes and cache identities. Deployment, authentication/social posting, and claiming perfect factual accuracy are outside this implementation.

## Decisions
- React/TypeScript/Vite in `web/`, using local branding, Inter, and independently implemented styles matching the archived 1280px three-column shell. A Vite development proxy targets the local API; a configurable public API URL supports later separate hosting. No provider credentials enter the client.
- Add `/feed` fixed to the Trump account, with original-author filtering, repost exclusion, and upstream cursors. Extend comments with an optional 100-row bound that stops pagination before scoring. The reader requests oldest-first comments and displays coverage.
- Add `/review` for one item at a time. Text harm uses the existing per-text cache. A separate cached Responses request supplies a short summary, factual verdict, claims and actual searched citations. Images also yield a full visual harm score; a failed image review has no invented benign score.
- Responses uses the selected OpenAI Terra model, HTTP/1.1, structured output, `web_search`, returned source metadata, and bounded tools/time/output. Accept cited URLs only if present in actual provider metadata. Factual verdicts without adequate cited claims fail validation. Opinion/no-evidence results retain their honest status and sources-checked flag.
- Reviews use existing durable claims/backoff and separate identities including prompt/schema/context/images. Source-check timestamps are retained on cache hits; explicit refresh can recheck evolving facts. Existing model-only `/analyze` behavior remains unchanged.
- Frontend requests run through a shared deduplicating two-request review queue. Every loaded post is queued; expanding a thread loads at most 100 comments and queues all of them. Content renders before reviews finish, with explicit status, progress, and retry. No fabricated live data; test fixtures are only supplied through a separate test/preview server.
- Meter hover previews are nonmodal. Click/tap/keyboard opens a native accessible dialog with source links, focus restoration, Escape and backdrop close. Search and saved-post navigation operate on loaded feed content; bookmarks persist locally.
- Review dialogs use a viewport-bounded flex column with a single scrolling body and fixed-in-layout header/footer. The original post grows to its full text height with readable typography; it has no nested scroll box or height cap. This fixes long posts being clipped into the former 135-pixel quote area while keeping dismissal and source recheck controls accessible on short screens.
- Local preview processes run under the current macOS login session's launchd supervisor, with repository-local ignored configuration/logs. A management command starts, stops, restarts and reports readiness for only these two jobs. The reader binds to 127.0.0.1:5173 and explicitly proxies to its matching API at 127.0.0.1:18787, leaving the existing 8787 listener alone. Jobs survive command-session exit and restart after crashes; they are not installed for automatic startup after logout/reboot. Secrets remain in the existing server-side .env, outside launchd configuration.
- The reader's product name is TruthSorta, with a distinct wordmark and asterisk icon in the existing purple/teal palette. Its dry, skeptical voice uses “Truth. With an asterisk.” and “Because all caps isn’t evidence.” in brand copy. Actual score explanations, evidence, uncertainty and source attribution retain their factual tone. The reader remains explicitly independent of Truth Social. Naming changes preserve bookmarks, score cache identity and existing deployment/service identifiers.

## Risks / Trade-offs
- Web checks can take time and incur cost → progressive bounded queue, permanent caching, visible progress/date, no eager fetching of unopened threads.
- Citations alone do not guarantee truth → label results as AI source review; expose claim-level evidence and insufficient-evidence states.
- Upstream retrieval may fail or stop → preserve earlier comments and coverage; never pretend 100 exist.
- Production has the prior API → local mock/browser validation and clear later rollout instructions; do not silently switch to fabricated content or deploy.

## Migration Plan
Run Python tests, frontend type/build checks, and mocked desktop/mobile browser tests locally. Deploy the API additions and frontend together only on a later explicit request. Preserve `.env` and SQLite data. Roll back the frontend/API code together while retaining cached data. New cache namespaces are ignored by old code.
