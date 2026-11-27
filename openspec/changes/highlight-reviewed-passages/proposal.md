# Proposal

## Why

Readers must currently open a whole-item review to find out which words explain a harm score or factual concern. Inline highlights and passage-specific details will make saved reviews easier to scan in every post and comment.

## What Changes

- Highlight reviewed sentences in feed posts, bookmarks, ranked posts and comments with distinct harm/factuality colors and graded intensity.
- Show only the selected passage's findings, claim verdicts, explanations and citations on hover, keyboard activation or tap; preserve original text, links and expansion.
- Provide a concise color key, accessible labels and explicit possible/unverified states. Explain that harm tint uses the saved item's content-harm severity because individual findings have no separate numerical score.
- Reuse saved reviews, keep unmatched/image-only findings out of textual highlights, and leave unreviewed text neutral.

## Capabilities

### New Capabilities

- `passage-annotations`: Faithful inline review highlights and accessible passage-specific evidence disclosure.

### Modified Capabilities

None. Existing review and ranking flows remain available.

## Impact

React text rendering, local annotation mapping, styling, browser regression checks and documentation. No API contract, grading rubric, provider, cache identity, background processing or deployment changes.
