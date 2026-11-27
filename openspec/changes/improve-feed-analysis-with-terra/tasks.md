# Tasks

## 1. Settings and offline test foundation

- [x] 1.1 Add development test dependencies and isolated fixtures that disable real `.env` loading, use temporary storage, and reject unexpected network traffic; verify a test run cannot contact Truth or model providers.
- [x] 1.2 Add validated settings loaded before module configuration, defaulting to OpenAI `gpt-6.1-terra` with reasoning `none` while respecting explicit overrides; verify local-file/process precedence, missing-key diagnostics, and no implicit Gemini switch.
- [x] 1.3 Update `.env.example` and README provider/setup guidance, and update only the ignored local `.env` to reuse the already verified working key; verify selected provider/model and restrictive permissions without printing key values or changing remote configuration.

## 2. Durable cache storage and identity

- [x] 2.1 Implement versioned SQLite result storage in `app/cache.py` with atomic commits, WAL, bounded lock waits, and safe errors; verify successful results survive closing/reopening the store and cannot silently fall back to memory when storage fails.
- [x] 2.2 Implement canonical per-result identities for text, metadata, images, model/provider, and rubric/prompt settings; verify relevant changes miss the cache while credential changes and different batch grouping do not.
- [x] 2.3 Retain completed results without TTL or automatic eviction and validate stored payloads on read; verify entries older than five minutes and beyond the old 512-entry limit remain reusable, and corrupt rows do not trigger paid recomputation.
- [x] 2.4 Add runtime database exclusions and document `AGENT_CACHE_PATH`, permissions, backups, and rsync preservation in `.gitignore`/README; verify database/WAL/shared-memory fixtures are ignored and the documented sync excludes the complete cache directory.

## 3. Cache coordination and recovery

- [x] 3.1 Implement transactional per-key claims, owner generations, and bounded waits across processes; verify simultaneous same-key requests share one active computation and overlapping claim groups cannot deadlock.
- [x] 3.2 Add expired-claim recovery and fenced commits; verify a worker killed before completion does not permanently block a key and an obsolete owner cannot overwrite the recovered result.
- [x] 3.3 Add coordinated forced refresh and separate fallback/retry records; verify failed refresh preserves completed results, concurrent refreshes share work, and provider retry backoff never expires successful entries.
- [x] 3.4 Document normal score-once behavior, deliberate refresh/version changes, and the remote-completion/local-commit crash window; verify the documentation matches the concurrency and recovery tests.

## 4. Validated scoring and per-item result reuse

- [x] 4.1 Update model request construction for the selected provider, Terra reasoning/output controls, and structured results; verify HTTP/1.1, bounded token settings, refusal/truncation handling, and no speculative format retry after provider errors.
- [x] 4.2 Validate harm responses by unique index, allowed category/level, finite bounded score, and rationale shape; verify missing, duplicate, malformed, and out-of-range items receive heuristic fallback while unrelated valid items survive.
- [x] 4.3 Integrate durable per-item cache lookup before key-availability checks in `agent.py`/`harm.py`, deduplicate pending text, and commit valid results per chunk; verify `/score`, overlapping batches, and comment scoring reuse one stored result and a later chunk failure never discards earlier successes.
- [x] 4.4 Derive batch engine from actual results, add original input indices and cache indicators, and retain ranking; verify all-agent, all-heuristic, mixed, empty, and duplicate-input responses, including intentional heuristic caching.
- [x] 4.5 Update scoring response models and README examples; verify OpenAPI documents numeric bounds and result metadata and clearly calls out the new `mixed` batch engine value.

## 5. Multimodal brief and analysis

- [x] 5.1 Add bounded `image_urls` validation and text/image message construction; verify HTTPS/data URL handling, file signatures, decoded-size/count limits, local-address rejection, and absence of local image downloads or Truth credentials in model inputs.
- [x] 5.2 Include supported post images in briefs with stable deduplication, `include_images`, and no comment fetch for `max_comments=0`; verify synthetic mixed-media and image-only posts and explicit image-processing failures.
- [x] 5.3 Validate complete brief output, preserve confidence zero, add model-only factuality and input coverage metadata, and integrate durable analysis caching; verify context/image/model changes miss, identical requests hit after restart, and current retrieval coverage is not replaced by stale cached diagnostics.
- [x] 5.4 Update analysis prompts and README/OpenAPI examples for images, omissions, mutable image URLs, and explicit refresh; verify the examples satisfy request validation and unsupported claims are presented as model triage without claimed external verification.

## 6. Public API limits and secret-safe relay behavior

- [x] 6.1 Enforce shared per-string/count/ID validation plus a streamed 4 MiB body limit before local execution or relay forwarding; verify boundary-size inputs, oversized chunked bodies, and malformed identifiers cause no outbound request.
- [x] 6.2 Centralize safe errors and recursive raw/relay JSON redaction; verify synthetic credentials never appear in direct/relayed raw objects, health, error strings, raw upstream bodies, or returned headers while post-not-found remains `404`.
- [x] 6.3 Handle relay connection/time-out/non-JSON failures, allowlist forwarded headers, and unify CORS including deployment configuration; verify permitted and rejected origins on success, error, and preflight with no credential/header forwarding.
- [x] 6.4 Document request limits, stable error codes, and CORS behavior; verify examples against route tests and check that `vercel.json` no longer overrides an origin restriction with a wildcard.

## 7. Feed coverage, budgets, and session recovery

- [x] 7.1 Return typed pagination coverage, retain earlier pages on failure, stop repeated cursors, and distinguish upstream/fetched/returned counts; verify zero upstream counts, filtering, later-page failures, page limits, and repeated-cursor fixtures.
- [x] 7.2 Propagate a shared work budget across transport retries, pagination, cache waits, and scoring chunks with a bounded facade timeout; verify mocked budget exhaustion starts no additional work, preserves completed scores, and yields partial results or the documented retryable error.
- [x] 7.3 Authenticate cron requests with constant-time comparison and forward only authorized refreshes to the session-owning relay; verify GET/POST refresh, missing/incorrect secrets, relay-only facade operation, and sanitized responses.
- [x] 7.4 Coordinate session recovery using the rejected token/generation; verify simultaneous 401s share a replacement sign-in and individual requests retry no more than once.
- [x] 7.5 Update README coverage/error semantics and prepare the separate rollout/rollback checklist with persistent-data exclusions and cron configuration; verify it preserves the database and does not require running deployment or restart commands during local implementation.

## 8. Integrated acceptance

- [x] 8.1 Run the complete offline suite across direct and mocked relay modes; verify repeated endpoint calls and a fresh process add zero provider calls for committed scores, concurrent identical misses share one computation, and all prior bug reproductions now pass.
- [x] 8.2 Validate generated OpenAPI and OpenSpec with `openspec validate improve-feed-analysis-with-terra --type change --strict --no-interactive`; verify the implemented API matches all four capability specs and no tracked task is marked done without its evidence.
- [x] 8.3 Inspect only this tool's final diff and report validation/remaining rollout work; verify no credentials or runtime databases are included, unrelated repository files are untouched, and no production/tunnel/service changes occurred.

## Workflow follow-up

- Apply begins only after the proposal workflow has presented these artifacts and the user requests implementation.
- Production rollout, remote environment updates, service restarts, tunnel changes, and any deployment smoke tests require a separate explicit deployment request.
- Archive only after the implementation and its required verification are complete.
