# Design

## Context
See proposal.md. Text review currently calls a separate triage scorer with a default 220-character excerpt, then performs a four-claim web review. Comments are eagerly batch-scored before the frontend reviews them. Existing caches persist indefinitely.

## Goals / Non-Goals
Provide a richer auditable review, eliminate routine-reply calls, and display only identified harmful comments. Do not infer secret intent, identity, or network coordination from a single slogan; do not crawl beyond the first 100 comments or change the selected model, credentials, or production.

## Decisions
- One sourced Responses review assesses the full item, images and parent context. Add structured findings for coded hate, dog whistles, dehumanization, scapegoating, exclusionary rhetoric, conspiratorial targeting, harassment campaigns, misinformation and disinformation, alongside existing categories. Each finding records a direct excerpt or image evidence, target, interpretation, certainty, source links and relevant claim indices. Identified coded interpretations require cited contextual references; disinformation requires evidence of deception. Repetition alone is never proof of coordination.
- Increase bounded review capacity to eight factual claims, eight findings, twelve sources, 6,000 output tokens and up to six search calls within the existing 45-second work budget. Expose coverage limitations; incomplete output remains an error. Preserve the existing deterministic factuality adjustment, without counting the mere falsity of a claim again in content harm.
- Add a reader-only candidate route returning at most the earliest 100 retrieved comments, excluding only conservative whole-message routine phrases without attachments. It performs no model work. Include counts and up to six examples of identical substantive comments from distinct accounts as observational context. Do not suppress short threats, numeric codes, unfamiliar symbols or replies with media.
- A shared phrase catalog serves both backend and frontend. The review endpoint also skips routine comments defensively. The frontend sends comment/post scope and attaches bounded repetition examples to the review identity. No provisional, failed, benign or uncertain-only comment is presented as a harmful finding. Aggregate status and a retry control remain visible so hidden failures are not described as benign.
- New review prompt/schema version means one new review per full input. Existing low-level score/brief caches remain valid; old source results remain on disk. New reviews and derived scores keep durable single-flight coordination. Normal reads never refresh them.

## Risks / Trade-offs
- Ambiguous coded language can produce false positives → require specific evidence, context, sources and uncertainty; no keyword-to-hate rule.
- Broader research can time out → bounded queue, explicit incomplete/error state and retry, never manufacture completion.
- Falsehood does not prove intent and duplicate text does not prove coordination → distinct categories, source/intent validation and prominent limitations.
- Harm-only presentation omits ordinary conversation → disclose that this is a filtered view of the first 100 comments and show selection counts.

## Migration Plan
Validate offline provider fixtures and adversarial examples, browser filtering/queue/detail flows, build and strict OpenSpec. Update the local preview only. Existing cached reviews require one new pass under this explicit rubric change; no bulk refresh or cache deletion. An opt-in model evaluation script can measure semantic behavior against curated positive/negative cases without pretending mocked tests prove model accuracy.
