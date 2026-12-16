# TruthSorta

For batched background reviews, durable item IDs, cache migration and provider configuration, see
[`docs/reviews.md`](docs/reviews.md).

To process posts and comments ahead of reader visits, use
[`scripts/warm-reviews.zsh start`](docs/prewarming.md). The resumable local runner
warms the newest 100 posts and their first 100 comments while reusing saved reviews.

**Truth. With an asterisk.** Because all caps isn’t evidence.

An independent reader and public FastAPI proxy for `@realDonaldTrump` posts + comments, with harm assessments and cited fact checks. Open the local reader at http://127.0.0.1:5173; see [`web/README.md`](web/README.md) for startup.

Open **Top 20** for saved rankings of untruthful posts, harmful posts, and unique commenters with their highest-harm comment. The [ranking guide](docs/rankings.md) explains the sample, score ordering, `GET /rankings`, and offline metadata backfill. Reviews now separate verbatim `CLAIM:` passages from the reviewed assertion and evidence explanation.

- **Clients never see** Truth username, password, OAuth client secret, or access tokens.
- Server signs in with the Vite first-party OAuth client (`password` grant) and refreshes on `401` / cron.

## Endpoints

| Method | Path | Notes |
|--------|------|-------|
| GET | `/health` | Safe status only (`session_cached`, `agent_configured`) |
| GET | `/posts` | Recent Trump posts |
| GET | `/posts/{id}` | Post + comments + agent harm scores |
| GET | `/posts/{id}/comments` | Ranked comments (`sort=harm_desc`) |
| GET | `/posts/{id}/brief` | Cached summary + text/image factuality triage |
| POST | `/analyze` | Text/image triage on `{post_text, comments[], image_urls[]}` |
| POST | `/score` | Agent harm score for one text |
| POST | `/score/batch` | Batched agent harm scores |
| POST | `/reviews/batch` | Return saved reviews immediately; queue missing observed IDs |
| POST | `/reviews/lookup` | Read saved results and background progress without inference |
| GET | `/reviews/{id}` | Read a saved assessment |
| GET | `/editorial` | All-archive harm and factuality statistics, eight weeks of word counts, and earlier-claim links for Trump's posts |
| GET | `/editorial/feed` | Paginate saved Trump reviews by checkable claims or high harm |
| GET | `/editorial/commenters/{author_key}` | Archived harmful replies by `id:123` or `acct:handle`, newest first. Accepts `limit` (1–20) and a numeric `cursor`. |
| GET | `/editorial/posts/{id}` | Read a reviewed Trump post and its evidence from the saved archive |
| GET/POST | `/editorial/posts/{id}/second-analysis` | Read or prepare an independent critique of a saved post |
| GET/POST | `/editorial/posts/{id}/comments/{reply_id}/second-analysis` | Read or prepare a critique of the published reply in that thread |
| POST | `/community/ratings/lookup` | Read counts for up to 50 post or reply IDs and the browser’s current choices |
| POST | `/community/ratings/{id}` | Set or change one browser’s harm rating for a published post or reply |
| POST | `/review` | Single-item review, explicit source refresh or local regrade |
| GET/POST | `/internal/resignin` | Cron-protected session refresh |

Community ratings use `none`, `low`, `moderate` and `high`. High includes the
most severe harm. Submit `{"level":"moderate","browser_id":"<UUIDv4>"}` to the
item endpoint. Repeating a rating is idempotent and choosing another level
moves the existing vote. The lookup accepts `{"item_ids":["123","456"]}` with an
optional `browser_id`. Its `items` map contains `counts`, `total` and
`your_rating` for each requested ID. A reader who supplies no identifier gets
public counts with `your_rating: null`. Historical five-level predictions
remain available at `/editorial/posts/{id}/guesses`.

The **Second analysis** section in Review & sources examines the original wording,
saved media transcripts, and cited passages. It covers gaps in the first review,
rhetoric and harm, alternative readings, and checks for future reviewers. Opening
the section requests a report for an older item. New publications enter the queue
automatically. Provider capacity waits resume from saved intermediate work. A
completed report is cached with its source revision. Supported
findings can activate a fixed, evidence-linked check for subsequent reviewers.
Community ratings and the second analysis are independent of the published score.

Legacy score/brief agent configuration (server only): `OPENAI_API_KEY`, `AGENT_PROVIDER=openai`,
`AGENT_MODEL=gpt-6.1-terra`, and `AGENT_REASONING_EFFORT=none`. The same selected
model handles harm triage and text/image analysis. Configure a different provider
explicitly; the presence of a Gemini key never selects Gemini automatically.
Set `AGENT_SCORING=0` for deliberate heuristic harm scoring. Model keys never go
to browser clients. The application reads `.env` before settings; process
variables override the file. Never commit `.env` or print its contents.

The local reader selects Mercury-3 for text and Gemini 3.5 Flash-Lite from a
billing-disabled project for images. Text items share bounded planning and review
requests; saved assessments appear immediately while missing reviews run in a
durable background queue. Existing assessments retain their original provenance.

## Persistent result cache

`AGENT_CACHE_PATH` selects the SQLite database (default:
`data/agent-cache.sqlite3` under this project). On Kali use a persistent local
path, for example `~/truth-trump-feed/data/agent-cache.sqlite3`. The Vercel facade
forwards requests to Kali and does not own the cache.

Completed harm scores and thread analyses have **no expiry or automatic eviction**.
They survive process restarts. The old `AGENT_CACHE_TTL_SEC` setting no longer
expires successful results. Harm scores are stored individually, so `/score`,
overlapping batches, and comment feeds reuse the same result. Cache identity
includes input, provider/model, prompt/rubric revision, and generation settings;
changing a key alone does not invalidate scores.

Workers on the same host coordinate pending work through database leases.
Normal repeats share a computation or consume the stored result. Failed or
missing model items remain retryable; their separately stored heuristic result
is labeled accurately. `AGENT_RETRY_DELAY_SEC` (default 60) controls retry backoff,
not successful-result retention. Existing `use_cache=false` explicitly refreshes
analysis; a failed refresh preserves the previous completed result.

A crash after a provider response but before its database commit can require a
repeat of that uncommitted call. This is not an exactly-once billing guarantee.
An unavailable or invalid cache returns `503`; the app does not silently switch
to memory or begin new paid work when storage is already known to be unavailable.

Keep the cache on a local filesystem, restrict access to its directory, and
monitor disk usage. Successful records are retained until explicitly removed;
there is no automatic pruning. Use SQLite's backup API for a live backup, or
stop the service before copying the database and its WAL state. Do not copy only
the main file while it is in use. Cached rationales can include source excerpts.

Code synchronization must preserve all runtime data:

```bash
rsync -av --exclude='.env' --exclude='.venv/' --exclude='data/' \
  --exclude='*.sqlite3*' ./ kali:truth-trump-feed/
```

Run that command only as part of an explicitly requested deployment. Do not add
`--delete-excluded`; do not overwrite remote credentials or the cache directory.

## Offline tests

```bash
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m pytest -q
```

Tests use dummy credentials, temporary databases, and mocked upstream responses.
They disable project environment loading and block outbound network connections.

## Local

Run these commands from the repository root. Set `TRUTH_OAUTH_CLIENT_SECRET`
in the ignored `.env` when using password sign-in.

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
test -e .env || cp .env.example .env   # configure server-only credentials
uvicorn app.main:app --host 0.0.0.0 --port 8787
```

## Vercel

Production URL: https://truth-trump-feed.vercel.app

Truth Social’s Cloudflare blocks Vercel datacenter egress. Production therefore
sets `TRUTH_RELAY_BASE` to a Kali host that *can* reach Truth (Cloudflare Tunnel
→ `uvicorn` on Kali). Clients only talk to Vercel; credentials stay on the relay.

Serverless entry: [`api/index.py`](api/index.py).

The **relay** (Kali) reads `TRUTH_USERNAME`, `TRUTH_PASSWORD`, and
`TRUTH_OAUTH_CLIENT_SECRET` for password sign-in. It reads `OPENAI_API_KEY` for
configured OpenAI analysis and `CRON_SECRET` when cron refresh is enabled. Vercel needs
`TRUTH_RELAY_BASE` and the same `CRON_SECRET` for cron forwarding; it can omit
Truth and model credentials in relay mode.

Session: password grant with the Vite first-party OAuth client; cached in-process;
coordinated recovery on `401` and daily cron `/internal/resignin`.

## After reboot

From this Mac (SSHs to Kali, refreshes trycloudflare URL + Vercel env, redeploys):

```bash
./scripts/start-trump-feed-relay.sh
```

On Kali only (prints the new tunnel URL; update Vercel separately if needed):

```bash
~/bin/start-trump-feed.sh
```

## Scoring responses

`POST /score` takes `{"text":"A comment"}`. `POST /score/batch` takes
`{"texts":["A comment","Another comment","A comment"]}`. Batch items remain
ranked by descending harm and carry `input_index` so clients can restore their
original order, including duplicates.

Each `harm` result contains `level`, `score` (integer 0–100), `ordinal` (0–4),
`categories`, `rationale`, `engine`, `model`, `cached`, and `fallback_reason`.
The batch `engine` is **`agent`, `heuristic`, or `mixed`**, based on the actual
items. An empty batch returns `engine: "heuristic"` and no items. Clients that
previously accepted only two engine values must allow `mixed`.

A cached successful agent result remains available if the provider key is missing.
For uncached inputs, provider failure or invalid individual output produces a
heuristic score with a safe `fallback_reason`, such as `agent_failed`,
`agent_unconfigured`, `agent_invalid_response`, or `deadline_exceeded`.
One failed item does not invalidate its valid neighbors. Deliberately disabled
agent scoring (`AGENT_SCORING=0`) also caches heuristic scores, without a failure
reason. `cached` describes reuse of the returned result, including a heuristic;
it does not imply the provider successfully scored it.

## Images and factuality

Text-only `/analyze` clients continue to work. Images are optional:

```json
{
  "post_text": "Describe this image and assess its claims.",
  "comments": ["What evidence supports the caption?"],
  "post_meta": "An illustrative public post",
  "image_urls": ["https://example.com/public-image.png"],
  "use_cache": true
}
```

Replace the illustrative URL with an accessible image. An empty `post_text` is
valid for image-only analysis. Supply at most four HTTPS image URLs (each at most
2,048 characters) or base64 `data:image/png`, `data:image/jpeg`, or
`data:image/webp` URLs. Inline images have a combined decoded limit of 2 MiB and
must match their declared file signatures. Embedded URL credentials, local
hostnames, and private/loopback literal addresses are rejected. The API passes
image references to the model; it does not download them locally or attach
Truth credentials. Model image-fetch failures return an error.

`GET /posts/123/brief?max_comments=10&include_images=true` includes up to four
unique supported post images in source order. Video/audio, duplicates, invalid
references, and excess images are omitted. `include_images=false` disables
images; `max_comments=0` avoids fetching comments altogether.

Briefs and analyses expose `input_coverage`: comments available/included,
comment truncation and retrieval completeness, post/metadata truncation,
images available/included/omitted, and attachment omissions. Retrieval failures
are identified with safe codes. Coverage reflects the current request even when
an analysis is reused. The default model context is limited to 10 comments,
180 characters per comment, and 1,200 post characters; `AGENT_MAX_COMMENTS`,
`AGENT_MAX_COMMENT_CHARS`, and `AGENT_MAX_POST_CHARS` configure those limits.
Harm prompts use up to `AGENT_HARM_CHARS` characters per text (default 220).
Full inputs and these limits participate in cache identity.

Factuality is model triage: `verification_method: "model_only"` and
`externally_verified: false`. No external fact-checking occurs. A visible claim
in a screenshot does not establish its truth, authenticity, date, or identity.
Confidence zero is preserved. These judgments remain fallible model outputs.

HTTPS image cache identities use the URL, since the relay never fetches image
bytes. If content changes at an unchanged URL, request `use_cache=false` to
refresh (`/analyze` JSON field or `/posts/{id}/brief` query parameter). Inline
images use decoded content identity. Changing image URLs, metadata, ordered
comments, or model/prompt settings also creates a distinct analysis identity.

## Limits, errors, and coverage

Both direct and relay routes validate inputs before external work. JSON bodies
are limited to 4 MiB even without Content-Length. Text fields are limited to
20,000 characters each; scoring batches accept at most 500 strings, analysis
accepts at most 40 comments, and `post_meta` accepts 500 characters. Status IDs
and pagination IDs contain 1–64 ASCII digits. Invalid fields return `422`;
oversized bodies return `413`. `/docs` and `/openapi.json` describe route-specific
query limits and response models.

Errors use `{"detail":{"code":"relay_timeout","message":"..."}}`. Validation
errors can also identify field locations and types, without echoing the input.
Stable codes include:

- `invalid_request` (422), `body_too_large` (413), `post_not_found` (404).
- `agent_unconfigured` (503), `agent_failed`, `agent_invalid_response`,
  `agent_refused` (502), `agent_timeout` (504).
- `cache_unavailable`, `cache_invalid`, `cache_busy` (503).
- `truth_failed`, `truth_invalid_response`, `session_unavailable`,
  `session_unauthorized` (502).
- `relay_failed`, `relay_invalid_response` (502), `relay_timeout` (504),
  `deadline_exceeded` (504).

Raw provider/Truth/relay error bodies are never returned. `include_raw=true`
recursively removes credential-shaped keys; known secret values are redacted
from public JSON. Client authorization/cookies are not forwarded to Truth or
the relay. Responses do not expose authorization or cookie headers.

Post/comment responses distinguish `comments_total` (Truth's reply count,
including a reported zero), `comments_fetched` (unique valid fetched rows),
and `comments_returned` (after harm filtering). `comments_coverage` reports
`complete`, `pages_fetched`, `stop_reason`, and `error_code`. Stops include
`max_pages`, `repeated_cursor`, `auth_required`, `upstream_error`,
`invalid_rows`, and `budget_exhausted`. Earlier pages survive a later-page
failure. Existing `comments_auth_required` and `comments_error` remain available.
A partial result is not evidence that the remaining comments are empty.

The relay shares a 45-second external-work budget by default, configurable via
`REQUEST_BUDGET_SEC` up to 45. Provider calls use at most `AGENT_TIMEOUT_SEC`
(default 12) of the remaining budget. Pagination, transport fallback, claim
waits, and scoring chunks share the allowance. Expiry prevents further outbound
work; completed scores persist and unresolved scores may use labeled heuristics.
An incomplete brief returns `504` and is not committed. The facade uses a
50-second transport timeout. Transport timeouts bound network operations;
cleanup and local serialization may take additional time.

`CORS_ALLOW_ORIGINS` defaults to `*`; set a comma-separated allowlist to restrict
browser access, for example `https://app.example.com,https://admin.example.com`.
Configure the facade's policy as well as the relay's. Direct, relay, error, and
preflight responses follow the same policy, without credentials. Vercel adds
no wildcard override. CORS governs browsers and is not API authentication.

## Separate rollout and rollback

The implementation is local until deployment is explicitly requested. The
following is an operator checklist for that later rollout:

1. Back up the existing code and remote environment securely, and use SQLite's
   backup API for any existing live database. Keep backups outside the public
   app directory. Retain the previous model settings for rollback.
2. Sync code with the exclusions shown above. Preserve remote `.env`, `.venv`,
   the complete `data/` directory, and any custom database path. Install the
   updated requirements in the remote virtual environment.
3. Configure the approved OpenAI key on the relay without logging it, together
   with `AGENT_PROVIDER=openai`, `AGENT_MODEL=gpt-6.1-terra`,
   `AGENT_REASONING_EFFORT=none`, and a persistent `AGENT_CACHE_PATH`. Legacy
   Gemini credentials may remain stored but are unused unless explicitly selected.
4. Set the same `CRON_SECRET` on the facade and relay. Both GET and POST
   `/internal/resignin` accept `Authorization: Bearer <secret>` or
   `X-Cron-Secret: <secret>`. Missing configuration disables the route (404);
   incorrect credentials return 401 before any sign-in. The facade authenticates
   first, then sends its server-controlled bearer secret to the session owner.
   Leave Truth and model credentials only on the relay.
5. Restart the relay and deploy the matching facade code only during the
   requested rollout. Keep the current tunnel unless a tunnel change is also
   requested. Validate health, images, a repeated score, and cron without
   printing credentials. Confirm a second score is cached after a relay restart.
6. For rollback, restore the prior code and provider settings, restart/deploy
   the affected services, and preserve the SQLite database and its WAL files.
   Old code may ignore the new cache; do not delete it. Returning to this version
   and the same configuration reuses the retained results.

## TruthSorta reader

TruthSorta — “Truth. With an asterisk.” — is the responsive reader in
[`web/`](web/README.md). It follows Truth Social's visual
layout and shows only Trump's original posts, with optional first-100 comment
threads. Harm meters open explanations and source-backed checks on hover,
click, tap, or keyboard activation. See the reader README for local startup.

`GET /feed?limit=10&max_id=...` returns `{posts, next_cursor, account}` with a
fixed Trump account and filters other authors, replies, and repost wrappers.
The cursor follows the raw upstream page, including when filtering removes rows.
Account objects now include public `avatar` and `header` URLs; comment objects
include media attachments.

`GET /posts/{id}/comments?sort=oldest&thread_sort=oldest&limit=100&max_pages=20`
returns at most the earliest 100 unique comments, stopping before scoring any
excess rows. The optional `limit` accepts 1–100; omitting it preserves existing
behavior. Coverage `comment_limit` identifies the requested cap; other partial
reasons retain their existing meaning.

`GET /posts/{id}/review-candidates` is the reader's unscored comment route.
It retrieves at most the earliest 100 unique comments, skips routine whole-message
acknowledgments and slogans without attachments, and returns candidate posts plus
`comments_fetched`, `comments_skipped`, `comments_returned`, and retrieval coverage.
It makes no model calls. Skipping never fetches beyond that first-100 window to fill
the list. Short threats, unfamiliar numeric codes/symbols, substantive additions
and media remain eligible. Up to six identical substantive comments by other
accounts are included as `related_comments`; this is observed repetition, not
proof of coordination. The prior ranked-comment endpoints remain available for
clients explicitly requesting the older content triage.

`POST /review` accepts `{text, context, image_urls, use_cache, item_type,
media_present, related_comments}`. `item_type` defaults to `post`; reader comments
use `comment`. Text is limited to 20,000 characters, parent/metadata context to
4,000, peer examples to six of 2,000 characters, and images to the existing four
image / 2 MiB limits. Routine comments are skipped defensively before any cache,
score or provider work. Media is never silently treated as a text-only cheer.

The **contextual-harm-v2** rubric reviews the entire item in one sourced Responses
request, including text, images, and supplied parent/peer context. There is no
preliminary paid 220-character harm score. It covers threats, targeted abuse,
coded hate, dog whistles, dehumanization, scapegoating, exclusionary rhetoric,
conspiratorial targeting, harassment campaigns, misinformation and disinformation.
It distinguishes endorsement from reporting/counterspeech and ordinary political
views. A phrase's presence is never sufficient proof of hate.

The response includes `{harm, content_harm, harm_composition, fact_check,
error_code, harm_scope, disposition, disposition_reason, rubric_version}`.
`fact_check.content_harm` contains the detailed assessment: score, level,
categories, rationale, findings, limitations, and `images_assessed`. Findings
include category, identified/possible status, exact text excerpt or visible image
description, target, explanation, qualitative confidence, source URLs, claim
indices, intent evidence, and campaign scope. Invented excerpts, mismatched image
evidence, unreturned citations, unsupported category assignments and missing
references are rejected. Coded interpretations need retrieved contextual sources;
disinformation needs cited false/misleading claims plus intent evidence. A documented
campaign requires citations; a mobilization call and observed repetition remain
separate scopes. Repetition alone does not prove coordination.

Research is bounded to eight claims, eight findings, twelve sources, six search
calls and 6,000 output tokens within the existing 45-second request budget.
Incomplete output fails explicitly. Coverage limitations remain visible. This
is model-assisted source assessment, not proof of the author's intent or a
comprehensive investigation of a network. `scripts/eval-contextual-harm.py` provides
an opt-in semantic evaluation; mocked validation tests do not establish model
precision or recall.

The reader counts a detail when correcting it would change the main assertion,
its consequences or a documented harm finding. For example, an endorsement
may name two candidates and allege a vote on taxes. The vote counts. The
candidate list stays in Review details. This test applies across verdicts.

For saved evidence, `fact_check.context_claim_indices` identifies background
details by their original zero-based positions. Keep those positions when
following citations. The optional file beside the cache, e.g.
`agent-cache.claim-context.json`, maps `app.claim_context.context_key(body,
assertions)` to lists of background indices. Build the ordered assertions
with `clean_assertion` and review relevance before revealing the verdicts.
An edited post or reordered claims require a fresh decision. Claims tied to
identified harm or a sourced contextual correction stay in the assessment.

The **impact-v6** regrade uses saved evidence without model, search, or image
analysis calls. Cited disputes start at 20 points and mixed claims at 10. Public
stakes add five, matched passages from distinct source hosts add up to four, and an identified
claim-linked harm finding can add three. One claim contributes at most 30,
with incidental errors capped at five. Exact duplicates count once. The
strongest contribution comes first, with each successive one at half the
preceding weight. The final total rounds once and stays within 60.

Each substantive unsupported assertion has its own `claim_risks` entry, even when an
identical assertion already contributed to the total. It starts at 5 points,
or 10 after an inconclusive check of one or more sources. An attributed
presidential assertion still unsupported after completed research starts at 20
and carries the TruthSorta rating **Lie**. The source verdict stays `unverifiable` and
`evidence_status` stays `gaps`. Intent requires separate evidence.

When the recovery ledger is present alongside the cache, the stronger rating
requires a matching completed `insufficient_record` decision. Predictions,
reported or rejected quotations, baseline-only findings, incomplete research
and comments retain the unsupported rating. Research can still update their
evidence. Public stakes and linked harm can raise risk. Unsupported claims
receive no citation bonus.

A post attributed to @realDonaldTrump during a presidential term receives a
**50% influence adjustment** on content plus factuality risk. The grade uses
the supplied author and timestamp and excludes future dates. Comments use
the reply author's context. Ordinary scores count in full through 55. Each four
additional points contribute one through 135, then each 28 contribute one,
up to 79. Mobilization adds five raw points and multiple forms of targeted
harm add three. The reader shows each component's applied share.

Identified racist abuse, targeted hate and violence occupy 80–99. The grade
weighs severity, specificity, confidence, incitement, mobilization, immediacy,
lethality, collective targeting, harmful imagery and overlapping hate and violence. In this band, factuality
and reach add up to four points together. A 100 requires a high-confidence
call for physical violence and a distinct assessed visual finding linked to
that call. A screenshot repeating the same words counts once. A legacy image
assessment can qualify if it explicitly documents the call, the separate
depiction and their connection. Text-only triage scores stay below 100.

Run the offline regrade against the archive containing `item_reviews`.
The verifier checks persisted grades against a fresh calculation, including
research decisions and any revisions that changed during the scan.

```sh
.venv/bin/python scripts/rescore-archive.py --database data/agent-cache.sqlite3 --all-reviewed --apply
.venv/bin/python scripts/rescore-archive.py --database data/agent-cache.sqlite3 --all-reviewed
```

These numerical weights are transparent **application policy**, not calibrated
probabilities, measured social harm or a legal incitement determination. The
[Dangerous Speech Project](https://www.dangerousspeech.org/libraries/guide) and
[UN Rabat threshold summary](https://www.un.org/peacebuilding/sites/default/files/documents/pbf_tip_sheet_on_hate_speech_final_rev_16_aug_2024.pdf)
inform the context dimensions, not these numerical weights. The
[White House profile](https://www.whitehouse.gov/administration/donald-j-trump/)
provides the current role reference. Calibration against independently reviewed
examples is still needed before interpreting score differences as risk magnitudes.

`harm_composition` exposes every contributing claim, requested/applied information
and authority points, role basis, evidence gaps, the severity ceiling, grading date
and policy version. The original `fact_check.checked_at`, verdicts and citations
remain unchanged. `/review` with **`regrade_only=true`** reads only compatible saved
evidence, even if `use_cache=false` is also supplied. A miss returns
`error_code=cached_review_missing`, with no new analysis. The reader offers
**Regrade saved scores** for loaded saved readings and **Regrade saved score** for
an open review; failed regrades retain the previous assessment.

A local bulk command reads the cache with network access disabled in its process:

```bash
.venv/bin/python scripts/regrade-cached-reviews.py --feed-snapshot data/regrades/current-feed.json
.venv/bin/python scripts/regrade-cached-reviews.py --apply --feed-snapshot data/regrades/current-feed.json
```

The default is a preview report. Feed snapshots supply existing author/date metadata
without fetching posts in the script. The apply command writes only derived grades,
checks source-record fingerprints, preserves incompatible legacy rows and excludes
the known synthetic evaluation corpus. Reports go to ignored `data/regrades/`.

`disposition` is `show` only for a completed review with identified harm or a cited
factuality contribution and a positive combined score; `hide` means the completed
review found no evidenced harm, `skipped` means routine content, and `unavailable`
means incomplete/failed assessment. Reader comment lists display only `show` results.
A text-only heuristic fallback can still inform a failed post review, but never
qualifies a comment as an identified harmful finding. Failures retain retry and
coverage status; they are not silently counted as harmless.

When OpenAI overflow is enabled, free-capacity failures for observed items continue
through the configured OpenAI model. The full-review route uses the existing
request pacing and provider cooldowns. Set `REVIEW_OPENAI_DAILY_LIMIT` to an
explicit daily ceiling when desired. Its default is zero, which leaves the
provider's limits and local RPM in effect. Optional claim research keeps a
20-request daily ceiling on the shared counter when full reviews use the
zero setting. The worker favors missing reviews before optional research.

The earlier contextual-harm-v2 extraction rubric uses a source-review identity including item scope, full input,
context, images, peers, model, prompt and schema. Existing low-level content/brief
caches are unchanged and old source reviews remain on disk. Only a missing contextual-harm-v2 extraction needs an initial review. The impact-v6 grade uses a separate derived cache key. Source reviews and composed
scores persist without routine expiry or repeat model calls, including across
restarts and concurrent requests. There is no bulk refresh or cache deletion.
Explicit `use_cache=false` rechecks sources; failed rechecks preserve the previous
complete review in the reader. Cache failures remain explicit errors.

To evaluate actual model behavior (explicit paid calls for uncached synthetic cases):

```bash
.venv/bin/python scripts/eval-contextual-harm.py            # corpus check only
.venv/bin/python scripts/eval-contextual-harm.py --live     # 17 positive/negative cases
```

Reports go to ignored `data/evals/`; successes reuse normal durable caches. Use
`--ids coded-antisemitism,counterspeech` for a selected regression. The grader checks
visibility, expected identified categories, and false-positive categories. Passing
this small corpus is a smoke check, not a measured population precision/recall.

Rubric references: [ADL contextual interpretation of symbols](https://www.adl.org/exposing-hate-signs-symbols-codes)
and [UNESCO on deceptive intent](https://www.unesco.org/en/query-list/d/disinformation).
Provider integration: [OpenAI web search](https://developers.openai.com/api/docs/guides/tools-web-search)
and [structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs).

See the [migration history](docs/migration-history.md) for the original GitHub reviews.
