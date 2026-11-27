# Design

## Context

See proposal.md. PostContent.TextContent renders all feed, bookmark, ranked and comment text, including links and a 650-character preview. Saved FactReview objects expose per-claim verdicts and source URLs, and harm findings with exact excerpts, category, status and confidence. Harm severity is item-level only. Existing claimQuote alignment preserves original wording with ambiguity and numeric guards.

## Goals / Non-Goals

**Goals:** One shared annotation renderer and passage-details surface, faithful original text, useful cached findings, accessible interactions and honest uncertainty.

**Non-Goals:** New per-sentence model grades, inferred malicious intent, whole-item scores copied onto individual sentences, highlighting unrelated text, rescraping/reprocessing, provider/cache changes or deployment.

## Decisions

- Build memoized sentence offsets from original text, preserving paragraph whitespace. Use exact unique text excerpts for harm findings and the conservative existing claim alignment for factual assertions. Skip image findings and unmatched/ambiguous passages. This avoids keyword-based hate detection or new model calls. Overlapping annotations attach to one sentence; all matched claims (including supported claims) can appear in its details, but supported-only/opinion text stays neutral.
- Map categories into threat/violence (red), hate/exclusion (purple), harassment/targeting (orange), privacy (blue), factual concerns (gold), and unresolved evidence (slate) families. Use graded gradient opacity from saved content-harm level for harm findings and disputed/mixed concern bands for fact checks. Unknown severity stays neutral, and possible findings/unverified claims retain explicit uncertainty indicators. Multiple families use separate color bands, never silently discard a lower-priority issue. Details expose exact categories and severity basis.
- Keep the original text selectable and linked URLs clickable. Each annotated sentence has one rounded inline-block container with a border and external spacing. Keyboard-operable text spans and sibling URLs sit within that container, so links never become nested interactive controls and adjacent same-color sentences remain visually distinct. Long-text preview clipping never changes the full passage shown in its details.
- Share a provider for one active passage surface. Mouse hover opens a dismissible preview that can itself be hovered to read/click citations; click, Enter/Space or tap opens a focus-trapped native dialog with the same passage-specific content. Outside click/Escape closes it and restores focus. Resize/scroll dismisses transient hover previews. A small closed color key accompanies annotated items, with a severity gradient and wording that unhighlighted text is not certified safe.
- Keep explanations concise and scoped to linked finding/claim records. Only their citations are shown; no unrelated whole-item sources, summary, authority adjustment or score. Preceding context is available separately where the saved assertion refers back to another sentence.

## Risks / Trade-offs

- Approximate paraphrase alignment → reuse numeric/ambiguity guards, retain source wording and labeled reviewed assertions, and prefer neutral text when unsure.
- Item severity is coarser than a sentence grade → explicitly label the inherited content-harm level, show no numerical passage score, and separate possibility/confidence from severity.
- Many colors or multiple concerns → restrained translucent fills, readable dark text, a concise legend, category labels and uncertainty line styles; combined colors retain every family.
- Longer content or embedded links → preserve whitespace, avoid nested controls, keep the existing expansion and responsive sizing, and test exact text reconstruction and touch targets.

## Migration Plan

Frontend-only local update. Existing saved reviews acquire annotations at render time with no cache migration or rewrite. Verify deterministic alignment and desktop/mobile behavior against fixtures and the live read-only saved rankings. Rollback removes only the new presentation layer.
