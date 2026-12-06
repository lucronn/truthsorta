## Context

The ranked card currently renders the complete item, the common assessment, and nested disclosures for evidence. Its expanded teaching section repeats the same Scripture for every disputed claim.

## Goals / Non-Goals

**Goals:** Fit the main assessment into a compact DOM node, expose a stable selector, and keep individual details accessible.

**Non-Goals:** Generate new assessments or change ranking criteria.

## Decisions

- Use the commenter card layout for ranked items and the main reader. Show full post and comment text with highlights, preserve paragraph breaks, and include a Share as image action. Group the author and score in one row and separate the review footer from the original with a rule.
- Use the same white or deep purple background for the reader, posts and comments. The system color preference controls the page, navigation, cards and evidence dialogs together. Choose score and verdict ink for the active background.
- Show one public-domain World English Bible excerpt from the lead saved observation. Prefer a grounded violence comparison when present. Retain all observations and applications in the full review.
- Print the saved judgement in sentence case, for example “Judgement: Hell”. A high or critical direct-content score and a conflicting comparison qualify for Hell. Show one verbatim, cited excerpt beside the judgement. Explanations, Latin labels, and additional passages belong in Review. Omit the teaching block when a verified quotation is unavailable.
- Present one factuality verdict and one harm score with its tier. Review holds the score breakdown, individual findings, source report, named targets and detailed image evidence. Hall entries carry their category, rank and sample information into the same dialog. Opening a saved item from the feed should present its own review without the Hall ranking context.

## Risks / Trade-offs

Full posts and comments vary in length. The header, score, and review controls use the same compact layout regardless of the length of the original.
