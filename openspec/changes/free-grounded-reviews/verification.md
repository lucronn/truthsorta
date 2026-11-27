# Verification — free grounded reviews

Local implementation, 2026-11-26. Production, Kali and tunnel settings were not changed.

## Automated checks

- Python regression suite: 283 passed, including optional ClaimReview adapter coverage. Tests prohibit external network access and do not load local credentials.
- Reader browser suite: 28 passed across desktop and mobile, including saved-ID reads, evidence passages, quota states, regrading, explicit refresh and failure preservation.
- Production frontend build passed.
- `openspec validate free-grounded-reviews --strict` passed.

## Existing data

- Backed up SQLite using its backup API before importing saved feed captures.
- All 288 pre-existing result rows retained identical fingerprints.
- Imported 11 compatible saved post reviews from local captures; repeat import was idempotent and made zero network calls.
- All 11 saved reviews returned through the running reader's API proxy with `cached=true`; the main cache recorded zero free provider calls during those reads.
- Final restart and repeated cache reads passed. Evaluation requests were carried into the local quota counter rather than resetting the allowance on activation.
- Incompatible and unmatched older results were preserved, not regenerated.

## Selected route

The local reader uses `openrouter_free` with `nvidia/nemotron-3.5-super-vl:free`,
an existing local OpenRouter credential, and zero price ceilings for prompt,
completion, request and image charges. Credentials remain in ignored local
configuration with mode 0600. Legacy OpenAI scoring/brief configuration remains
unchanged. The preview's health endpoint reports the free route and no paid fallback.

Gemini, Ling and Particle were also probed. Observed failures included overload,
upstream capacity limits, constrained-decoder schema limits and inconsistent
model output. These were rejected rather than saved as successful reviews.
The optional human ClaimReview lookup is implemented but not configured: the
available Google key was restricted to Gemini. The temporary service-availability
probe was reverted; the Fact Check Tools API is disabled as before.

## Live evidence

Bounded evaluations use an isolated cache and synthetic fixture text, without
scraping Truth or reprocessing the current feed. Reports and raw provider response
bodies are under ignored `data/free-review-check/`; no request headers or keys are
recorded.

- A true Apollo 11 date claim returned two cited sources and matching passages.
  Its repeated review made zero provider calls.
- A false 1959 landing-date claim was distinguished from its true components;
  factuality contributed 30 harm points. The application corrected an inconsistent
  model headline to mixed from saved claim verdicts, with zero provider calls.
- A synthetic red image was visually assessed and no harmful content found.
  No factual assertion is invented for the accompanying personal preference.
- The coded-hate fixture identified coded targeting, conspiratorial targeting
  and exclusionary rhetoric at 55/100 content harm. Its source documents
  established the contextual meaning, while separate claims without direct
  evidence remained unverified and added no falsehood points. The final check
  completed in 30.2 seconds, with four source passages and reported cost 0.
  Repeating the saved assessment made zero provider calls.
- Live OpenRouter responses with usage metadata reported cost 0.

## Limits

These are smoke checks, not a demonstration of parity with Terra or a calibrated
accuracy benchmark. Free providers were intermittently slow or unavailable.
Successful planning and retrieval survive a later-stage failure, so a retry can
resume synthesis without repeating those stages. The selected local cap is 50
model calls per day, typically about 25 new reviews before retries; cached reads
and local regrades do not consume that allowance. One hundred uncached substantive
comments exceed that free allowance.

The model selects numbered passages and the server copies their original source
wording. Quotations are also checked against retrieved text with whitespace/Unicode
typography normalization. This proves the passage was supplied, not that the
model's interpretation is correct. Discovery uses the unofficial Bing adapter,
and source coverage is bounded. Missing/contradictory evidence stays explicit.
