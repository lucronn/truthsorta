# Saved reviews and fast processing

## Batched reader requests

The reader coalesces posts and comments into `POST /reviews/batch` with
`{"item_ids":["123","124"]}` (at most 100 observed IDs). The response's `items`
map contains `done` plus `result`, `pending` plus `phase`, or `error` plus a safe
`error_code`. Cached results return immediately without waiting for missing items.
`POST /reviews/lookup` accepts the same shape and only reads status/results; it
cannot enqueue or start provider work. No input text or credentials are required.

On a persistent relay, two local workers drain a SQLite queue. Up to eight text
items share a planning call and a synthesis call, bounded further by 24,000 input
characters and 24,000 source characters per item. Identical search queries within
the group are retrieved once, while each item's distinct queries remain covered.
Each result is independently validated and committed. Image items use a separate
vision request pair, preferring Google and falling back to configured free OpenRouter capacity. Progress distinguishes planning, source retrieval,
image reading and synthesis. The reader polls in groups every 800 ms while work
is pending, slowing to at most once per minute for long capacity waits. Routine phrases never consume model quota.

The workers use the existing final-result leases: simultaneous clients share
work and completed scores never expire. A crashed worker's unfinished work can
resume after its 150-second lease, while its completed items remain saved.
Provider work has a 120-second overall budget. Transient timeouts, invalid output,
upstream failures receive up to three attempts with
persisted cooldowns. Retried groups split into individual items; successful stages
are reused. When Mercury repeatedly fails on text, the final attempt can use the
configured billing-disabled Google project, within Google's separate quota. The
saved review identifies the model that completed it.
The reader displays the scheduled recovery. Rate and daily limits remain pending
in `rate_wait` or `quota_wait`, with a retry delay; these waits do not consume
failure attempts. Workers resume automatically and recover old terminal quota
failures on startup. Eligible posts take priority over comments. Exhausted
non-quota failures remain explicit and require a new submission after cooldown.
Polling never initiates retries; the durable workers do. As with all provider integrations, a crash between receiving a response
and committing it can repeat uncommitted work; this is not an exactly-once billing
guarantee. The Vercel facade forwards both routes to the persistent relay.

## Final editorial review

Every new model-produced card and every research revision passes through GPT-6.2 Sol using OpenAI fast processing. Sol receives the original post or reply, attachments, the draft, the available source passages and a preview of the derived harm and scripture assessments. It can correct attribution, add or remove assertions, revise harm findings, and correct screenshot text. The application derives the final score and teaching from the approved findings.

Sol can request targeted source searches. A new factual verdict must cite a passage that the server retrieved. Closing an unresolved assertion requires a completed search. If retrieval or Sol fails, a private draft remains available for retry. Readers can still access the previous published revision.

The saved fact check retains the upstream provider and model. Its `final_review` records Sol's model, fast tier, decision time and changed fields. Reading a saved card or recalculating its grade uses the existing review. Historical cards retain their original provenance until revised. Routine comments excluded locally never enter editorial review.

Sol uses the existing server-side OpenAI review key, independently of the upstream provider or the optional fallback switch. Fast processing and any additional OpenAI web searches are billable. The reviewer and paid research share `REVIEW_OPENAI_RPM` and any configured `REVIEW_OPENAI_DAILY_LIMIT`. [OpenAI fast processing](https://developers.openai.com/api/docs/guides/priority-processing/)

## Reviewing the existing archive

On the production host, `./scripts/backfill-sol-reviews.zsh install` starts the resumable user service. Use `./scripts/backfill-sol-reviews.zsh status` to see the saved cohort, published receipts, pending work, retry reasons and observed token usage. For a bounded run, use `./scripts/backfill-sol-reviews.zsh run --limit 16` before starting the service.

The runner reads saved posts and replies. Up to 16 cards share an editorial prompt and schema. Each card has its own images, passages and validated decision. Replies can share their parent text, and identical research queries reuse retrieved documents. Cards already signed by Sol take no additional editorial calls. The previous review stays readable until the new revision commits. The feed warmer runs independently.

## Expanding presidential post history

On the relay, `.venv/bin/python -m app.post_history run --target 500 --state-dir data/post-history-500` starts before the oldest saved presidential post. An explicit `--before POST_ID` sets a different starting point. The collector records its boundary and selected IDs before queueing work. Reuse the same arguments to resume. It respects feed backoff and the existing provider limits while reviewing posts already collected. Supplemental workers accept only selected post IDs and share the final Sol review across cards. Use `status --state-dir data/post-history-500` in place of `run` to see how many originals have been collected and reviewed.

## Weekly recap

Select a metric to chart the last eight weeks of dated original posts. Choose a bar to see that week’s breakdown or select **All dates** for the full archive. Links preserve the week and metric. The archive compares the latest two full UTC calendar weeks. A selected week compares with the week immediately before it when both periods are complete and have data.

- **Average harm** and **High + critical** use scored posts, including zero scores. A dash means the sample has no measurement.
- **Disputed** and **Unsupported** use posts with assessed claims. Each post counts once per applicable category, so the percentages can overlap. Unsupported includes claims labeled “Lie”. The verdict breakdown counts individual claims and lists “Lie” separately.
- **Reviewed** divides completed reviews by dated posts. Changes in rates use percentage points.
- **Political names and terms** covers eight weeks of original text. **Mentions** counts every occurrence and **Posts** counts each post once per term. Both omit the author's name and signature.

## OpenAI fallback

Set `REVIEW_OPENAI_FALLBACK=1` on the relay to use GPT-6.1 Terra when existing
providers cannot complete an observed review or leave factual claims
unresolved. It uses the existing server-side OpenAI key, or a dedicated
`REVIEW_OPENAI_API_KEY`. Full reviews reuse compatible saved plans and retrieved
evidence. Targeted follow-ups search only unresolved assertions and accept
sourced verdicts only when the quoted text can be read from a retrieved public
page. The review retains the original content score and already resolved
claims, with separate fallback metadata for the new research.

The shared local allowance defaults to 30 Responses calls per minute. A daily limit applies
when configured. A full review can require a plan and synthesis. A claim research call
can use up to four web search tool calls. These requests can incur OpenAI
charges. Anonymous requests and routine replies cannot use the paid fallback.
Completed results and targeted attempts are cached. The background worker also
checks recent saved gaps as capacity returns, prioritizing posts. To revisit specific saved
reviews, run `.venv/bin/python scripts/research-saved-claims.py ITEM_ID`. Add
`--apply` to spend quota and attach a new revision to that item.

## Durable item reviews

The reader supplies `item_id` (post or comment ID) and `post_id` (root post ID) to
`POST /review`. `/feed` and `/posts/{id}/review-candidates` register observed inputs.
The server rejects unseen IDs and mismatched text/images, and uses the observed
author, date, parent and peer context. Anonymous `/review` inputs remain supported.

Default requests reuse completed evidence across provider/model changes. Results
retain their original model and `checked_at`; this is not a fresh fact check.
The SQLite registry has no routine expiry. Changing a peer sample does not restart
an identified item's review. Changed text/images/context requires an explicit
source recheck (`use_cache=false`). Successful rechecks retain immutable history;
failed rechecks leave the previous binding intact. `regrade_only=true` never
performs new model, search or image work.

`GET /reviews/{item_id}` reads a saved assessment and derives its current harm
composition without inference. Missing evidence returns `cached_review_missing`.
If a later scrape observes an edit, it returns `review_content_changed`; the old
revision remains in history and is not presented as verification of edited text.

Import compatible older results from existing captures before switching providers:

```sh
.venv/bin/python scripts/import-review-cache.py data/regrades/current-feed.json
```

The importer disables network connections, matches the full historical review
identity, never guesses missing content, and preserves original result rows.
Repeat imports are idempotent. Back up SQLite with its backup API before migration.
The original agent provider settings must still identify the old cache during an
import. Free review routing has separate settings, so existing OpenAI identities
remain discoverable without switching those settings.

## Independent evidence and free inference

Each extracted factual claim gets its own search. The planner's contextual
queries supplement those searches. Source selection rotates through queries to
give each claim a chance to contribute evidence. When a document must be
shortened, passages that match the search take priority.

For an observed first-party Trump post, an unresolved factual claim gets a
second search oriented toward official records and published fact checks. A
single claim-only inference call can assess the newly retrieved passages. It
preserves the original content-harm findings. The reader shows the query and
whether the follow-up concluded, remained inconclusive, or could not be
completed. A contradiction requires evidence about the same claim and scope.
Previously saved reviews only acquire this detail when their sources are
rechecked or an editorial correction is attached to the relevant claim.

`REVIEW_PROVIDER` selects only the sourced reader reviews; it does not change
`AGENT_PROVIDER` for the existing scoring/brief endpoints. Supported values:

- `agent`: the existing OpenAI/gateway review path.
- `mercury`: direct Inception `mercury-3`, using `REVIEW_MERCURY_API_KEY` and
  `REVIEW_MODEL=mercury-3`, with low reasoning and strict structured output.
  It uses the account's existing allowance; this setting does not guarantee a
  permanently free service. Mercury-3 is text-only. Image items route explicitly
  to `REVIEW_GEMINI_API_KEY` and `REVIEW_VISION_MODEL=gemini-3.5-flash-lite`.
  If Google is unavailable, the configured `REVIEW_OPENROUTER_API_KEY` enables
  `nvidia/nemotron-3.5-super-vl:free` as a vision fallback. Saved compatible plans
  and evidence are reused, and the fallback still receives the original images.
  A verified Groq free-tier account can provide a third independent vision route
  after Google and OpenRouter. If no compatible service has capacity, image reviews can wait or use the configured OpenAI fallback.
- `openrouter_free`: explicitly pinned free vision models. The default is
  `nvidia/nemotron-3.5-super-vl:free`; `inclusionai/ling-3.2-flash:free` and
  `particle-ai/particle-1:free` are configurable alternatives. Set
  `REVIEW_OPENROUTER_API_KEY` and `REVIEW_MODEL`. Every request requires structured
  output support and sets prompt, completion, per-request and image price ceilings
  to zero for the OpenRouter request. When used as Google's vision fallback,
  `REVIEW_OPENROUTER_DAILY_LIMIT` defaults to 50 (maximum 50) and
  `REVIEW_OPENROUTER_RPM` defaults to 10 (maximum 20), independently of Mercury's
  limits. All OpenRouter models share the same persistent service counter.
- `gemini_free`: set `REVIEW_GEMINI_API_KEY` from a billing-disabled project and
  select `gemini-2.5-flash-lite`, `gemini-3.5-flash-lite`, `gemini-3.6-flash`, or
  `gemini-3.8-flash`. Model availability does not establish free quota; confirm the
  project's billing status. Enabling billing later changes that guarantee.

Independent search uses DDGS's explicit Bing backend, followed by public page
retrieval. Discovery snippets never establish a factual verdict. Optional
`FACTCHECK_API_KEY` enables Google Fact Check Tools lookup first alongside search;
it must belong to a project with that API enabled and permit that API. An existing
Gemini-only key is insufficient. Do not loosen another app's key restrictions.

The model plans claims over full text and images, then applies the contextual
rubric to the retrieved evidence. Each factual claim citation needs a matching
quotation from supplied evidence. The model selects numbered source passages;
the server copies the original wording and URL, so model-generated paraphrases
cannot masquerade as quotations. The synthesis schema requires exactly the
planned claim count. Missing/duplicate claim indexes, unseen passage IDs and
unseen source URLs are rejected. The API includes quotes,
retrieval dates and content hashes. Models can still misinterpret sources; inspect
the explanations, dates and links. Retrieval can miss relevant evidence, especially
for recent events. Missing sources produce an unavailable/insufficient-evidence
state, never a fabricated verified claim. Human fact-check ratings are attributed
to their publishers rather than automatically copied onto similar claims.

If an individual query fails, other successfully retrieved documents remain
available. If all queries fail, content-harm analysis can still complete, but
factual assertions remain unverified and the retrieval outage is disclosed.
Source-dependent findings still require evidence; missing sources cannot justify
misinformation, disinformation or a definite coded interpretation. A completed
zero-point content assessment remains visible as **Content only**, with factual
risk explicitly unresolved. A missing assessment still shows no numerical score.

Image-only posts are planned from the image contents, even when their captions
are empty. The citation wire format accepts up to five known passage references
per claim, matching the saved claim's source capacity; unknown references remain
invalid. Planning and synthesis have additional output-token headroom for complex
posts, without extending their request deadlines.

The application derives harm levels/categories from identified findings and the
headline verdict from individual claims. Supported plus disputed becomes mixed;
unresolved evidence cannot become an all-supported headline. No factual claims
means opinion/satire, rather than a factual assertion that failed verification.
Each claim also identifies whether its cited passages directly support or
contradict it, conflict, or supply context only. Contextual documentation of a
hate symbol can establish its meaning while leaving a separate political or
economic allegation unverified; it cannot by itself add falsehood points.
These label rules also apply when reading saved free reviews, without rewriting
their original evidence or check date and without another model call.

Exact routine phrases without media are cached locally as `no_verifiable_claim`.
Routine comments remain excluded and receive no public score. Substantive insults,
allegations, ambiguous symbols and image posts still get analysis. Successful
planning and evidence stages survive retries. Source refresh explicitly renews
retrieval; ordinary reads and regrading do not.

`REVIEW_DAILY_REQUEST_LIMIT` caps model calls (not posts): defaults to 50 for
OpenRouter, 250 for Gemini and 5,000 for Mercury. `REVIEW_REQUESTS_PER_MINUTE`
defaults to 10 (30 for Mercury). Mercury's separate Google image route uses
`REVIEW_VISION_DAILY_LIMIT=250` and `REVIEW_VISION_RPM=10`. These are local ceilings,
not promises of provider capacity. The
application counter is shared by processes in SQLite; provider quotas may be lower
or already consumed by other apps. OpenRouter's allowance is shared across models.
Daily windows follow UTC for OpenRouter/Mercury and Pacific time for Gemini. Eight
compatible text items need two calls instead of sixteen; 100 short text comments
need at least 26 calls, with more groups for long inputs, images or retries.
Independent web retrieval still takes time. Cached results remain available.
A quota error does not mean zero
harm, and keys/accounts are not rotated to bypass limits.

### Third free vision service

Set `REVIEW_GROQ_API_KEY` and `REVIEW_GROQ_FREE_TIER=1` only after checking that the
key belongs to a **Free** organization in the Groq console. This confirmation is
required because Groq also accepts keys from paid organizations. Keep that
organization on the Free tier; the integration does not change its billing plan.
The pinned model is `qwen/qwen3.8-27b`, with structured output and original image
inputs. The health endpoint lists configured routes under `reviews.vision_services`.

Local ceilings are `REVIEW_GROQ_DAILY_LIMIT=1000` (maximum 1000),
`REVIEW_GROQ_RPM=10` (maximum 30), 8,000 tokens/minute and 200,000 tokens/day.
Requests and tokens are reserved atomically in the shared SQLite cache; validated
usage metadata settles estimates, and unknown/failed usage remains reserved.
Upstream retry/reset headers take precedence when a limit is hit. The local daily
window is conservative accounting, not a promise of the provider's reset schedule.

Groq supports at most three images. The adapter preserves the entire item, schema,
rubric and source evidence and estimates their token cost before making a call.
It skips prompts that cannot leave at least 1,024 tokens for a response, bounds
output to the remaining free-tier request budget, and never drops images or cuts
evidence to fit. Ineligible items continue waiting for a compatible service.
Some reviews need a minute between planning and synthesis because of the token
limit; saved plans and evidence survive that wait. Completed reviews never rerun
just because another provider was added.
On worker startup, a changed configured vision-service list wakes pending quota
waits so the newly available service can be tried. Provider counters and cooldowns
are retained, and restarting with the same service list keeps existing wait times.

Current provider references: [vision and image limits](https://console.groq.com/docs/vision),
[free request/token limits](https://console.groq.com/docs/rate-limits),
[strict JSON schemas](https://console.groq.com/docs/structured-outputs), and
[Free versus paid billing](https://console.groq.com/docs/billing-faqs).

Public page/image requests resolve and pin public IPs, validate every redirect,
avoid ambient credentials/proxies, and cap body size/time. Unsupported or blocked
images do not become a complete text-only assessment. Search and free models have
no availability guarantee; production can later replace the retrieval adapter.

Google Search grounding was not selected: its shared-result retention restrictions
conflict with this application's permanent shared review cache. No Google-grounded
responses are imported into the new evidence pipeline.

The local preview selects Mercury-3 for text and Google Flash-Lite for images.
The Google key's project was verified billing-disabled before activation.
Five live text fixtures using saved source documents completed in two calls in
16.9 seconds; reading the saved results took 29 ms with no provider calls. The
fixtures covered supported, disputed, opinion, unverified and coded-hate content.
A synthetic image check took 2.3 seconds. These are small fixture measurements,
not an accuracy equivalence claim or a live-feed latency guarantee.

Inception documents an API wind-down on December 28, 2026:
[provider documentation index](https://docs.inceptionlabs.ai/llms.txt).
Before then, an operator can switch to the already configured Google project
with `REVIEW_PROVIDER=gemini_free`, `REVIEW_MODEL=gemini-3.5-flash-lite`,
`REVIEW_DAILY_REQUEST_LIMIT=250` and `REVIEW_REQUESTS_PER_MINUTE=10`, then restart
the local service. This does not invalidate saved reviews. Provider model/quota
availability must be checked at that time. Do not deploy changes to Kali or
Vercel without an explicit deployment request.

To repeat the bounded batch benchmark with saved source fixtures, choose an
isolated cache (the script rejects the configured app cache):

```sh
.venv/bin/python scripts/benchmark-reviews.py \
  --evidence-cache data/free-review-check.sqlite3 \
  --cache data/benchmark-isolated.sqlite3 \
  --output data/speed-review-check/benchmark.json
```

The second run reuses all successful results. No new Truth requests or search
queries occur; only uncached synthetic fixture reviews consume provider calls.

Run a deliberate small live check in an isolated cache (consumes free quota):

```sh
.venv/bin/python scripts/check-free-review.py --provider openrouter_free \
  --model nvidia/nemotron-3.5-super-vl:free --name nasa-check
```

Provider responses and reports are written under ignored `data/free-review-check/`
without request headers or keys. Repeat the same successful check to verify zero
provider calls. This command never scrapes Truth or reprocesses the feed.
