# Design

## Context
The durable queue and write-once result cache work, but all-or-nothing retrieval and invalid model responses strand observed content. Saved evidence already provides material for regression cases. Latest user settings select Mercury for text and billing-disabled Gemini for vision.

## Goals / Non-Goals
Goals: complete missing content assessments, preserve honest factual uncertainty and completed reviews, recover transient failures without manual refresh loops.
Non-goals: blanket model rescoring, score inflation, marking missing evidence as falsity, new credentials, production deployment.

## Decisions
- Retain successful query results independently and expose failed retrieval as a coverage limitation. With no sources, still analyze content and constrain factual findings to unverifiable/opinion/satire; do not claim external verification.
- Diagnose output failure causes using isolated copies of current inputs. Bound model repair/retry and keep strict validation of claims, images, excerpts and citations. Empty captions never exempt factual assertions within images.
- Add a finite persisted retry budget for transient background failures. Respect provider cooldowns and lease ownership; successful results remain write-once. Polling remains read-only. Terminal failures remain explicit.
- On the final text-review attempt, Mercury may use the already configured billing-disabled Google model, honoring the user's existing Google fallback preference. Google quota and provenance remain independent; no OpenAI or billed fallback is introduced. Missing Google configuration leaves Mercury selected.
- Retry missing reviews through the same batch submission path, retaining valid results. Display scheduled retry status and recover transient polling errors without launching duplicate inference.
- Display an existing zero-point content assessment as content only when factual risk is unresolved. Keep the factual uncertainty label and explanation; genuinely missing assessments still show a dash.
- Recover only currently failed/missing observed items using saved source stages where available; compare baseline successful payload hashes before and after local activation.

## Risks / Trade-offs
More robust completion may produce a scored content assessment with unresolved factual claims. The UI must keep those limitations prominent. Retries can consume additional quota, so attempts and timeouts are bounded; quota exhaustion cannot trigger paid fallback. Cached incomplete checks retain their original limitations until explicitly rechecked.
