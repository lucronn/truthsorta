# Proposal

## Why
The reader's short text triage misses context-dependent abuse and does unnecessary work on routine replies. The user requests deeper detection of coded hate, dog whistles, hate campaigns and disinformation, and a comment list limited to substantive harmful content.

## What Changes
- Review full text and images together with parent context and bounded observed repetition evidence, returning detailed findings with excerpts, targets, uncertainty and citations.
- Skip conservative whole-message matches for routine acknowledgments and slogans before any scoring or source calls.
- Retrieve the first 100 comments without eager scoring; show only completed reviews identifying harm, with accurate skipped/pending/failed counts.
- Version the richer review rubric, retaining old cache entries and saving new successes permanently.

## Capabilities
### New Capabilities
- `contextual-harm-review`: Evidence-grounded contextual findings and harm-only comment selection.
### Modified Capabilities
None; existing capabilities remain in unarchived changes.

## Impact
Reader candidate API, review schemas/prompt/validation/cache identity, frontend queue/filter/detail UI, tests and documentation. **BREAKING:** `/review` fact data uses a richer content-harm assessment instead of the old image-only assessment; new rubric results require one assessment and are then cached. Existing low-level scoring routes remain compatible. No deployment or secret changes.
