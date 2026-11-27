# Design

## Context
See proposal.md. The existing SQLite cache already provides leases, generations, atomic completion and durable results. The reader sends complete text/context/images to `/review`; requests currently have no item ID. The current source-check prompt also assesses harm. Legacy `/score*` uses independent OpenAI scoring.

## Goals / Non-Goals
Preserve all prior evidence and the harm-composition policy. Make newly requested reader reviews use free inference, keeping the legacy scoring provider separately configured. No bulk reprocessing, model-name guessing, production deployment or secret rotation.

## Decisions
1. Use a dedicated free-review settings object. Live probes found Gemini models intermittently unavailable, while OpenRouter's NVIDIA Nemotron Super vision model returned a valid full plan. Support explicitly selected free OpenRouter models with zero prompt/completion/request/image price ceilings, alongside Gemini on the verified billing-disabled project. Select the route that passes bounded full-review checks. No automatic model/key rotation or paid fallback. Strict structured outputs support planning and synthesis; vision is never interpreted as instructions.
2. Separate retrieval from inference. Use Google Fact Check claim lookup only when enabled and usable, and DDGS with an explicit Bing backend for independent web discovery. Read bounded public pages, prioritize primary/institutional and established fact-check sources, and require evidence quotations for factual claim verdicts. No Google Search grounding results enter the durable cache. Search snippets are discovery hints, not proof.
3. Two bounded model stages: full-item claim/context planning, then evidence-backed synthesis using the existing contextual harm rubric. Require the planned claim count in the synthesis schema. The model selects numbered passages; the server copies original source wording and constructs citation links, rejecting missing/duplicate claim indexes or unseen passage IDs. The headline verdict, severity label and category list derive from the individual claims/findings. Persist successful planning stages so quota failures need not repeat them. Unknown/coded/hostile content is not classified as benign by a broad regex. Only the existing exact routine phrase policy can skip all inference.
4. Extend SQLite with input aliases, observed item inputs, review bindings and immutable history. Existing provider-specific rows stay untouched. Generic requests remain supported; identified reader requests are validated against server-observed input. Provider-independent aliases support cache reuse, while original model provenance remains attached.
5. Preserve explicit source refresh as a deliberate new revision; routine ingestion only reads committed work. Regrading remains network-free. A read-only `/reviews/{item_id}` lookup exposes saved assessments. First-party reader requests carry item and parent IDs.
6. Shared SQLite daily request counters and provider cooldowns stop retries from draining quota. Public messages distinguish quota exhaustion, evidence failure and content changes. No background paid retry or bulk processing is introduced.

## Risks / Trade-offs
- Unofficial public web discovery can be blocked or change → bounded failures, explicit limitations, independently replaceable retrieval adapter; never label search failure as verified.
- Free model quotas are project-wide and change → conservative configurable caps, provider 429 cooldown, preserve completed stages and expose pending status.
- Website text is adversarial and may resolve to internal infrastructure → public-address validation, connection pinning, redirect validation, bounded decompression/body sizes, no credentials or ambient proxies.
- Free Gemini output quality is not established as equivalent to Terra → retain the strict rubric and citation validation, evaluate representative cases, preserve provenance and keep existing scores.
- No fresh evidence beyond a cached check date → show original timestamps; explicit recheck remains available.

## Migration Plan
Back up the SQLite database. Import compatible existing reviews using saved feed snapshots without network access. Copy only the selected key into the ignored local environment with restrictive file permissions. Activate free review routing locally and restart the local preview after tests. Rollback is restoring `REVIEW_PROVIDER=agent`; aliases/history continue to preserve prior results. Production remains untouched.
