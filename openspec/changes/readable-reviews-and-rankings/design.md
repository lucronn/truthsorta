# Design

## Context

See proposal.md. The registry stores canonical review inputs but not public display metadata. Reviews are immutable, and provider output claims often paraphrase original text. The frontend has a shared review queue and responsive dialog; detail text is small and the long original quote precedes the verdict. Current provider selection remains Mercury/Google as requested in later user instructions.

## Goals / Non-Goals

**Goals:** Read existing results in bulk, preserve author metadata, provide transparent rankings and presentation-only quote attribution.

**Non-Goals:** New grading weights, character judgements about commenters, exhaustive historical scraping, provider calls to rewrite old claims, deployments.

## Decisions

- Store sanitized public PostItem snapshots beside observed inputs in an additive metadata table. Ingestion writes both; local snapshot import may fill matching metadata without changing canonical inputs. Older inputs reconstruct username/date/text from ingestion context and disclose absent avatars. Raw upstream payloads are never stored in this table or returned.
- A GET /rankings endpoint joins observed inputs, bindings/aliases, and completed results once, checks input identity, composes current policy grades from saved facts, and returns three bounded lists plus coverage. This avoids per-row API round trips or rescraping. Posts require Trump attribution; comments require an observed Trump parent. Skip unknown authors and routine, zero-harm, changed or invalid results.
- Untruthfulness uses the existing factuality_risk (sourced disputed/mixed claim contributions, maximum 60), then combined harm, then stable numeric ID. Harm uses combined score, factuality risk, ID. Unique commenters group by account ID, with normalized handle fallback, and select their highest-scoring qualifying comment. Titles remain snarky; the methodology explicitly ranks comments rather than personal character.
- Original quotation is a presentation operation: unique exact substring first, then conservative word-form and information-weighted sentence/adjacent-sentence matching. Required numeric anchors and competing passages guard against misleading matches. Pronoun-led sentences may show the preceding sentence separately as context. Returned quoted characters always originate in item.content_text. Unmatched assertions remain labeled paraphrases with a control opening the one shared original-text viewer; never repeat the full post as a claim quote. Image interpretations never get a false verbatim label. No review schema/prompt/cache identity change.
- The dialog leads with summary, fact tally, and section navigation; original text and calculation expand on demand. Fact cards separate original quotation, verdict, explanation, and evidence. Rankings reuse score meters and the same dialog; seeding saved review state never submits work.
- Default disclosure is concise: score rationale, categories and arithmetic live together in one closed score-explanation panel; the score shortcut opens it before scrolling. Contextual findings and limitations have separate closed panels. Fact and ranking explanations expand on demand while claim quotations, verdicts and claim source links remain visible. Hover previews show a score, verdict and short takeaway without calculation paragraphs. Native details/summary controls preserve keyboard and touch behavior, reset on reopening a different review, and do not make requests. Feed brief previews clamp visually with the complete text available in the review. The ranking banner uses less vertical space.

## Risks / Trade-offs

- Historical metadata missing → reconstruct known handle and date only, use initials for unavailable avatars, backfill from compatible existing captures, and preserve public photos on future ingestion.
- Existing captures may lack all commenter photos → a bounded one-time public-profile lookup can fill available display metadata during local activation; rankings themselves remain offline and unchanged reviews are never regenerated.
- Approximate claim alignment → conservative thresholds, numeric anchors and ambiguity rejection; use an explicit unmatched paraphrase and shared original-text access when uncertain.
- Sample bias → show observed/reviewed counts, dates and explicit first-100 thread sampling; never claim all-time or platform-wide coverage.
- Existing results may be imperfect → retain sources, check dates, uncertainty and explicit recheck/regrade controls; do not silently rescore.
- Large saved corpus → one database scan and batched model validation, only top twenty serialized in each list; no provider latency.

## Migration Plan

Create the metadata table additively. Update ingestion and the offline importer. Test offline fixtures and browser navigation on desktop/mobile, then restart only local preview services. Back up SQLite before local metadata backfill and verify preexisting result hashes. Rollback code leaves the additive table harmless and all original results intact.
