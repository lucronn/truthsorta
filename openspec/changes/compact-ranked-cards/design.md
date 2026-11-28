## Context

The ranked card currently renders the complete item, the common assessment, and nested disclosures for evidence. Its expanded teaching section repeats the same Scripture for every disputed claim.

## Goals / Non-Goals

**Goals:** Fit the main assessment into a compact DOM node, expose a stable selector, and keep individual details accessible.

**Non-Goals:** Generate new assessments, change ranking criteria, or add image download tooling.

## Decisions

- Render the existing ranked article in the compact layout by default. Use a bounded verbatim excerpt and preserve the full item under a disclosure.
- Group Scripture rows by passage, keep both directions visible for a mixed comparison, and expose all observations from the existing detailed review.
- Keep separate scores for factuality risk and combined harm when the Factuality tab calls for both. Use the harm metric as the entry point to its review.

## Risks / Trade-offs

The excerpt and grouped rows only summarize the review. The full item and saved explanation stay close to the card and the excerpt is labeled.
