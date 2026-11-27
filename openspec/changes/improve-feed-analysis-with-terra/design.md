# Design

## Context

See `proposal.md` for motivation and the four delta specs for behavior contracts. The application is a small synchronous FastAPI service with an asynchronous Vercel relay middleware. Kali owns Truth credentials, the OAuth session, and model calls. Vercel's configured maximum function duration is 60 seconds.

Read-only inspection and mocked local reproductions established these starting points:

- `app/agent.py` stores results in process dictionaries with a five-minute TTL and a 512-entry cap. Brief keys omit `post_meta`; neither cache identifies provider/model or prompt configuration.
- An omitted harm item produces an `agent` score of zero. A provider exception makes the entire scoring request fall back, including previously successful chunks. Batch engine metadata reflects configuration rather than actual results.
- `post_brief` drops the comment-fetch error and passes only text to the model. Post media URLs are already parsed into `PostItem.media_attachments`.
- Batch/comment collection sizes are limited, but their individual strings are not. `parse_post` and `parse_comment` return unsanitized raw objects; `_public_safe` does not sanitize string error bodies.
- `load_dotenv()` executes after modules capture settings. Relay middleware excludes `/internal/`, so facade cron refreshes act locally despite credentials residing on Kali.
- There is no project test suite. The surrounding pentest repository contains unrelated uncommitted work; edits and tests must remain in this tool directory.

The current project OpenAI key failed a metadata request with `401`. The existing active Codex OpenAI key succeeded for `gpt-6.1-terra`. These checks did not rotate keys or make completion requests. No credential value belongs in source, specs, fixtures, logs, or tool output.

## Goals / Non-Goals

**Goals:** preserve endpoint compatibility for valid requests, add explicit image context, make completed result reuse durable, and test failure paths without Truth traffic.

**Non-Goals:** distributed caching across multiple relay hosts, a new task queue, a frontend, automated model routing by content, or a guarantee of exactly-once billing across a crash between the provider response and the local commit. Infrastructure rollout remains separate.

## Decisions

### 1. Centralize settings without coupling runtime to Codex

Introduce a small settings module that loads the project `.env` before resolving values, with process environment precedence. Existing modules consume validated settings instead of import-order-dependent environment snapshots. Default to `AGENT_PROVIDER=openai`, `AGENT_MODEL=gpt-6.1-terra`, and `AGENT_REASONING_EFFORT=none`. Preserve supported explicit legacy provider overrides, but remove implicit Gemini selection when a Gemini key happens to exist.

During the later local apply step, reuse the already verified working key in the ignored local `.env` with restrictive permissions, without displaying it or changing the source credential. Runtime reads only its environment, never a user's Codex authentication files. Remote `.env` changes remain a rollout operation.

Keep the existing `httpx` transport and HTTP/1.1. Retain Chat Completions because this service needs no tools or multi-turn state and Terra supports both that endpoint and image input. Send structured output, `max_completion_tokens`, and the explicit reasoning setting; omit unnecessary sampling controls. Select a supported request format by provider configuration instead of retrying all failures with another format. Reject refusals, truncated completions, malformed JSON, and invalid response shapes before caching.

Alternative considered: migrate to Responses at the same time. It is unnecessary for this scope and would widen parsing and compatibility changes. References: [Terra capabilities](https://developers.openai.com/api/docs/models/gpt-6.1-terra), [Chat Completions request fields](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create).

### 2. Add vision to the existing analysis contract

Extend `AnalyzeTextRequest` with `image_urls=[]`; validate at most four images, HTTPS URLs up to 2,048 characters, or inline base64 PNG/JPEG/WebP with a combined decoded limit of 2 MiB. Check base64 validity and matching file signatures. Reject embedded URL credentials, local hostnames, and non-public literal IP addresses. Pass accepted URLs to OpenAI directly; do not introduce an arbitrary URL downloader on Kali.

Build the user message from a text part plus ordered `image_url` parts with `detail=auto`. Treat text and image contents as data, including any embedded instructions. The brief endpoint chooses up to four unique `type=image` attachments in source order, using the original URL or an available preview if the original is absent. Unsupported media are counted as omitted. `include_images=false` sends no images; `max_comments=0` skips comment retrieval entirely. A provider image failure is a typed analysis error, not an invisible text-only retry.

Add an `input_coverage` object to brief/analyze responses for counts, truncation, comment completion, and safe comment error codes. Add `verification_method=model_only` and `externally_verified=false`. Keep existing summary/claim fields and preserve legitimate zero confidence. Coverage for the current feed retrieval is composed after cache lookup so a cached brief cannot restore an obsolete fetch error or completeness claim.

Image URL identity means the exact validated URL, with fragments removed but query parameters preserved. Inline image identity is a digest of decoded bytes and MIME type. URL-backed media are treated as stable references; clients using mutable URLs must explicitly refresh. This avoids downloading every image just to determine a cache hit. [Image input documentation](https://developers.openai.com/api/docs/guides/images-vision).

### 3. Use SQLite as the durable result store on the relay

Add `app/cache.py` using Python's built-in SQLite support. Configure `AGENT_CACHE_PATH`; default locally to a `data/agent-cache.sqlite3` path resolved relative to the project, and document a persistent absolute path on Kali. The relay-only Vercel facade does not open or own this database. A direct deployment without a writable persistent path must not claim durable caching.

Use WAL mode, full synchronous commits, a bounded busy timeout, short transactions, and one connection per operation/thread. Store schema version, cache key, result kind, actual engine/model, validated result JSON, and completion timestamp. Keep separate ownership/lease and temporary failure-backoff records. Do not store API keys, raw prompts, raw image payloads, or provider error bodies. Protect the data directory and database files; keep database, WAL, and shared-memory files outside Git and exclude the entire runtime data directory from deployment synchronization.

Successful rows have no TTL and no automatic eviction. An optional bounded memory layer can accelerate reads but must fall back to SQLite, and evicting memory never deletes durable rows. `AGENT_CACHE_TTL_SEC` becomes deprecated and must not expire successful results. Manual pruning is outside this change. Database initialization/migration is idempotent; an incompatible/corrupt record or unavailable database produces a stable retryable cache error, not a silent paid recomputation.

Alternative considered: keep the current dictionaries or add Redis. Dictionaries cannot satisfy restart persistence; Redis adds an external service unnecessary for the existing single Kali relay. SQLite supports the required shared-host worker coordination without a new production dependency.

### 4. Identify results by meaning and cache harm items individually

Hash a versioned canonical JSON representation rather than the current NUL-delimited concatenation. Identity includes operation kind, full input text, provider and credential-free endpoint identity, configured model, reasoning/output settings, prompt/schema/rubric revisions, and clipping settings. Brief inputs additionally include metadata, ordered selected comments, and ordered image identities. Do not include the API key or transient retrieval diagnostics. Include both full supplied inputs and the effective prompt configuration so changed content cannot accidentally alias a clipped earlier request.

Harm identities describe one independently scored input. They must exclude batch size, input index, neighboring texts, and the aggregate output-token cap derived from chunk size; include the per-item output policy revision instead. Otherwise single-item and batch requests would unnecessarily rescore the same text. Prompts must explicitly assess each item independently.

Keep separate agent and heuristic namespaces. Intentional heuristic mode, empty text, and valid agent results are durable; temporary fallback can reuse a durable heuristic result while recording a provider retry time. Default retry backoff is 60 seconds and applies only to unfinished agent work. A valid cached agent result is read before checking current credential availability. Configuration resolution must remain stable when a selected provider's key is absent so its completed entries remain addressable.

Deduplicate uncached harm identities before chunking, retain a map from each input position to its identity, and expand results back to all original positions. Cache completed scores per item, commit every valid chunk before starting the next, and preserve successful earlier chunks when another fails. Derive top-level `engine` from actual item engines, including `mixed`; return `input_index` alongside existing batch text/harm fields. Add a per-result cache-hit indicator without persisting request-specific cache flags.

### 5. Coordinate work with transactional leases

Before a provider call, atomically claim missing identities with owner tokens, generations, and lease deadlines. Claim groups in deterministic key order and process identities owned by the current request before waiting on identities owned elsewhere. Never hold a database transaction during network I/O. Completion uses a compare-and-set against owner/generation, preventing a stale owner from overwriting a recovered computation.

Set leases longer than the bounded provider work window (initially 90 seconds for a 45-second work budget), and use bounded waiting for competing requests. Waiters reuse committed rows or receive a retryable busy/deadline outcome; they do not launch speculative duplicate calls. Expired abandoned leases can be reclaimed. Successful late results can still be committed by a valid owner even if the original client disconnected.

`use_cache=false` bypasses completed-result reuse but still participates in coordination. Keep the previous completed row while refreshing, and atomically replace it only on validated success. Concurrent refreshes for the same generation share the refresh. Sequential explicit refreshes are intentional exceptions to normal score-once behavior.

Alternatives considered: a process mutex or a task queue. A mutex cannot coordinate multiple workers; a queue is unnecessary for bounded synchronous requests. Leases recover crashes, but a crash after OpenAI computes and before SQLite commits can require another provider call. No local cache can guarantee exactly-once remote billing across that failure window; this limitation must be documented honestly.

### 6. Validate results and make partial success visible

Use strict provider response models and explicit per-index validation. Reject duplicate/out-of-range indices, missing entries, invalid levels/categories, non-finite or out-of-range scores, and malformed rationales. Preserve valid items and compute heuristic fallback only for unresolved items. Keep the existing heuristic rubric; derive ordinal from the validated level. Bound strings and list lengths in briefs, require a nonempty summary, and reject invalid response containers rather than coercing a string into a list of characters.

Return a typed comment collection outcome from `TruthClient.descendants` with rows, completeness, pages read, and a safe stop/error reason. Stop repeated cursors and retain previously fetched rows. `comments_total` uses an upstream reply count whenever it is not `None`, including zero; `comments_fetched` is pre-filter and new `comments_returned` is post-filter. Coverage and sorting are recomputed for each request without changing cached scores.

### 7. Bound public and upstream work without widening deployment scope

Enforce the 4 MiB body limit while reading ASGI request chunks, before relay forwarding, without trusting Content-Length. Apply the shared item and identifier validation in facade and direct modes. Use a monotonic 45-second work budget across pagination, cache waits, and agent chunks; cap each HTTP operation by its remaining allowance and avoid starting another operation when none remains. Use a 50-second facade relay timeout to leave response overhead beneath Vercel's 60-second limit. These are work/time-out controls, not a latency SLA for an external service.

Centralize public error serialization: retain a `detail` field, add stable codes, omit upstream bodies and raw exception strings, and use `404` for missing posts, `502` for failed dependencies, `503` for unavailable configuration/cache, and `504` for expired operations. Public raw objects and relayed JSON pass through the same recursive credential-field redactor. Relay headers use an allowlist; never forward client cookies, authorization, cron secrets, or hop-by-hop headers into public relay requests. Preserve only safe response headers such as content type and validated retry timing.

Use a single effective CORS policy for all response paths and remove conflicting static wildcard deployment headers if necessary. Authorized `/internal/resignin` calls authenticate first with constant-time comparison, then refresh locally or call exactly that endpoint on the configured relay using the server cron secret. Do not broaden forwarding to arbitrary internal routes. Session recovery compares the rejected token/generation before replacing it, preventing concurrent 401s from invalidating a newer session.

### 8. Verify behavior offline before any live activation

Introduce a small development test dependency file and pytest suite. Disable `.env` loading in tests, use dummy credentials, isolate each database in a temporary directory, and fail tests on unexpected network calls. Use `httpx` mock transports and synthetic post/media/provider fixtures. Cover cross-process cache reuse and claims, abandoned leases, refresh failure, partial batches, empty/duplicate inputs, model/config changes, body limits, image payload construction, coverage, error redaction, CORS, and cron/session behavior.

The principal acceptance check is a provider-call counter: repeated successful scoring from another endpoint and a new process must add zero calls. A concurrent same-input test must record one active computation. Test malformed model output separately from deterministic API contracts; do not claim mocked tests establish model judgment quality.

## Risks / Trade-offs

- Permanent cache growth → store compact validated results, preserve the data directory, document disk usage/backup responsibility, and leave deletion explicit.
- Crash between provider completion and durable commit → use short immediate commits and leases; disclose that recovery can repeat an uncommitted remote computation.
- Model aliases or mutable image URLs change behind a stable name → retain the score-once policy, version deliberate model/rubric changes, and document explicit refresh for mutable media.
- Image analysis increases latency/cost and can misread visual text → cap inputs, keep reasoning disabled by default, report coverage, and describe factuality as model triage.
- Provider cannot fetch a Truth media URL → return a typed error, keep other cached results, and allow explicit inline image input; do not silently fabricate image coverage.
- Persisted rationales can contain source excerpts → restrict local file access and backups; do not expose a public cache browser.
- SQLite assumes a shared local filesystem on one relay host → keep the facade stateless; revisit storage only if multiple relay hosts are introduced.
- Public explicit refresh can intentionally incur new work → preserve existing API compatibility and body/work limits; a separate authorization/rate-limit policy is outside this change.

## Migration Plan

1. Implement and validate locally using the offline suite. Update examples to OpenAI Terra, persistent cache configuration, image inputs, and response metadata. Update only the ignored local environment with the existing working key during apply; do not rotate credentials.
2. Prepare a rollout checklist and rsync exclusions for `.env`, `.venv`, and the full runtime cache directory. Document consistent cron configuration on facade and relay. Do not execute the start script, rsync, service restart, tunnel change, or Vercel deployment as part of this change.
3. When deployment is explicitly requested later, back up remote configuration and persistent data, configure the selected OpenAI key/model/cache path on Kali without printing secrets, deploy code while preserving data, and restart deliberately. Verify one synthetic text/image request and its cache hit before using feed traffic.
4. Roll back application/configuration if necessary while preserving the new cache database. Old versions will not use the durable cache; clearly report that limitation instead of deleting the data. Retained explicit provider overrides support a deliberate provider rollback.
