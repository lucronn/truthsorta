## Context

The ranked card currently renders the complete item, the common assessment, and nested disclosures for evidence. Its expanded teaching section repeats the same Scripture for every disputed claim.

## Goals / Non-Goals

**Goals:** Fit the main assessment into a compact DOM node, expose a stable selector, and keep individual details accessible.

**Non-Goals:** Generate new assessments or change ranking criteria.

## Decisions

- Use the commenter card layout for ranked items and the main reader. Show full post and comment text with highlights, preserve paragraph breaks, and include a Share as image action. Group the author and score in one row and place review information and actions in a labeled footer with a separate background.
- Show one public-domain World English Bible excerpt from the lead saved observation. Prefer a grounded violence comparison when present. Retain all observations and applications in the full review.
- Present Amen, Mixed, Rebuke, or HELL from the saved teaching comparison. HELL requires a conflicting comparison and high or critical direct-content harm. The label describes the reviewed wording. Show identified targets in the summary and keep the color key, full target list, and ranking context in the footer disclosure for comments.
- Keep separate scores for factuality risk and combined harm when the Factuality tab calls for both. Use the harm metric as the entry point to its review.

## Risks / Trade-offs

Full posts and comments vary in length. The header, score, and review controls use the same compact layout regardless of the length of the original.
