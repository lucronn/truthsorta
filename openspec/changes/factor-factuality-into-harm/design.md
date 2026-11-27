# Design

## Context

See proposal.md for motivation. `/review` combines an existing text harm assessment (or visual harm from the sourced review) with a separately cached fact check. Those paid cache keys incorporate provider schemas and prompts. They must remain stable.

## Goals / Non-Goals

Derive an explainable factuality contribution locally. Preserve the existing model and provider prompts, source provenance checks, and content-only scoring APIs. No deployment or automatic refresh of saved evidence is part of this change.

## Decisions

- **Versioned saved-evidence regrade:** `impact-v2` assigns 30 points to a cited disputed claim and 20 to a cited mixed claim, deduplicates normalized exact claim text, sorts strongest first and weights successive claims by 1, 1/2, 1/4, etc., rounding half up. The total is bounded below 60 before rounding. Specific sourced claims determine contribution; an overall label does not erase individual findings. Supported, opinion, satire and unverifiable claims add no falsehood points. These weights are an explicit product policy to be calibrated against human-reviewed examples, not a scientific estimate.
- **Authority and uncertainty:** A post explicitly attributed to @realDonaldTrump with a supplied timestamp inside a documented presidential period receives a 50% uplift on evidenced content plus factuality risk. This combines institutional authority and potential national/global amplification; actual exposure is unknown and is never invented. The first-party feed supplies author/date context; arbitrary API context is attribution, not authentication. Parent-post context never grants a commenter presidential status. Zero evidenced risk receives zero uplift. Unknown roles/dates receive no uplift. Critical scores require an already-critical content assessment; otherwise the derived score is capped at 69 until stronger severity evidence exists. Unverified claims and incomplete source coverage remain visible evidence gaps; a zero assessed component with gaps is displayed as unresolved risk, not minimal harm.
- **Separate response metadata:** Add `content_harm` and `harm_composition` to the reader response, including content/combined scores, requested risk, applied adjustment, eligible claim indices, policy version, completion status, and explanation. Keep `harm` as the displayed combined result. Preserve existing provider schemas and harm category enums to avoid invalidating paid results.
- **Derived cache namespace:** Include the speaker profile and all regrading policy settings in the derived identity, while leaving source-review and content provider prompts/schemas/keys unchanged. Save completed compositions with the existing SQLite claim mechanism in `composed-harm`. Keys include policy configuration and component content, omitting transient cache flags and latency. Include evidence check time so an explicit refresh creates a corresponding result. Changing this policy does not invalidate source or content caches. A failed source review yields a clearly provisional content result with no completed composition cached.
- **Consistent severity:** Preserve content severity when no points change; after a positive adjustment promote using established numeric thresholds while retaining a higher baseline severity. Facts never cancel threats or abusive content.
- **Presentation and refresh:** A compact breakdown appears in the hover card and detail dialog. Pending/error states say the score covers content only. Failed rechecks preserve the previous complete harm, base component, factuality result, and composition together, avoiding a new base score paired with old evidence.

Alternatives: re-prompting the harm model would repeat paid work and make contribution opaque; simply mapping the overall fact verdict would incorrectly penalize unsupported claims. Both are avoided by deterministic composition over validated saved claims.

## Risks / Trade-offs

- Fixed weights are a product judgment → expose them, name the policy version, and document that scores are assessments rather than objective truth.
- Source-backed model judgments can be wrong or become stale → retain citations and checked time, preserve explicit recheck, and do not equate lack of evidence with falsehood.
- Existing cache flags describe component reuse → give the combined result its own cache status and keep component statuses separate.

## Migration Plan

No database schema migration. On first review, derive the new score from existing saved components. Validate unchanged paid cache identities, concurrent/restart reuse, UI behavior, and offline suites. Update only the local preview. A rollback to the previous code ignores the separate derived namespace; production deployment remains a separate user action.

## Saved-reading migration

A cache-only API mode and local backfill command must refuse missing saved evidence rather than calling a provider. The command reads compatible contextual source reviews, records old/new scores and source fingerprints, and writes only derived compositions. Existing locally captured feed inputs identify speaker/date context; one bounded unscored feed read may obtain current attribution metadata if needed. Legacy incompatible records are reported and preserved. No search, image analysis, provider calls or automatic evidence refresh occurs. The UI retains a previous result if a cached-only regrade is unavailable.

References informing context dimensions (not numerical weights): [Dangerous Speech Project](https://www.dangerousspeech.org/libraries/guide), [UN Rabat threshold summary](https://www.un.org/peacebuilding/sites/default/files/documents/pbf_tip_sheet_on_hate_speech_final_rev_16_aug_2024.pdf), [presidential role profile](https://www.whitehouse.gov/administration/donald-j-trump/). These concern different domains; this app does not claim a legal incitement determination.
