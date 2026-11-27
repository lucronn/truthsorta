# Proposal

## Why

The feed currently sends only text to Gemini, while the user wants OpenAI GPT-6.1 Terra to analyze post images as well. Successful scores expire after five minutes or a process restart, and offline reproductions show missing model items becoming zero-harm scores, misleading fallback labels, context-insensitive brief caching, and incomplete response redaction.

## What Changes

- Use `gpt-6.1-terra` through OpenAI by default, reusing the existing working key without rotation or disclosure. Preserve explicitly configured provider overrides; never silently fall back to Gemini.
- Add bounded image inputs to `/analyze` and automatically include supported post image attachments in `/posts/{id}/brief`. Report which inputs were analyzed and distinguish model triage from independently verified facts.
- Persist successful harm scores and brief/analysis results on the Kali relay. Reuse them without routine expiry across requests and restarts; deduplicate identical inputs and concurrent work. Changed inputs, model, or rubric get distinct cache identities. Explicit refresh remains available.
- Validate model results, preserve valid scores during partial failures, and use clearly labeled heuristic fallback for missing or invalid harm items. Derive batch engine reporting from actual results.
- Bound input sizes and outbound work, preserve useful partial comment results, make relay and provider failures predictable, protect all raw/error response paths, and route authorized cron refreshes to the relay that owns the session.
- Add deterministic offline regression coverage and document cache persistence, model/image behavior, and a separately executed rollout.
- **BREAKING (invalid or oversized requests only):** reject overlong batch/comment strings, oversized bodies, and malformed identifiers instead of accepting unbounded input. Existing valid requests and successful response fields remain supported; new metadata is additive. Batch `engine` can additionally be `mixed` when results use different engines.

## Capabilities

### New Capabilities

- `agent-provider-routing`: Explicit provider selection, model-compatible requests, safe diagnostics, and predictable OpenAI failure behavior.
- `multimodal-thread-analysis`: Text/image analysis, coverage metadata, bounded image selection, and truthful factuality presentation.
- `persistent-analysis-cache`: Durable result reuse, versioned identities, request deduplication, concurrency coordination, and recoverable cache failures.
- `public-feed-reliability`: Bounded public requests, validated score results, partial-feed semantics, secret-safe responses, and relay-aware cron refresh.

### Modified Capabilities

None. This is the project's initial OpenSpec capability inventory.

## Impact

Affected modules are `app/agent.py`, `app/harm.py`, `app/main.py`, `app/models.py`, `app/parse.py`, `app/truth_client.py`, `app/http_transport.py`, and `app/session.py`, with focused settings/cache helpers and an offline test suite. Configuration/documentation changes include `.env.example`, `.gitignore`, development dependencies, `README.md`, and CORS configuration in `vercel.json` if needed for consistent policy. Use Python's SQLite support for relay persistence; a shared external database is outside this change.

The deployment remains Vercel forwarding to Kali. Named tunnels, deployment, service restarts, remote credential changes, external fact-checking/search, video/audio analysis, and changes to the scoring rubric are out of scope. Production activation is a separate user-authorized operation.
