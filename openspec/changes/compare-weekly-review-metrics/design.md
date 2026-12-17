# Design

## Context

The API keeps eight Monday-based UTC weeks and an archive of dated originals. A week may have posts with no completed reviews, or reviewed posts with a genuine score of zero.

## Goals / Non-Goals

Make the same definitions usable for the whole archive and for one week. Keep the operation read-only and reuse the existing saved verdicts, scores, examples and word exclusions.

## Decisions

- Aggregate by date with a shared counting rule. A substantive claim contributes once to its verdict and a post contributes at most once to each affected-post count.
- Compare averages over scored posts, high and critical counts over scored posts, affected posts over posts with claims, and completed reviews over dated originals. Use percentage points for changes in rates.
- Preserve the week and metric in the recap URL. Offer example links to the reviewed claim. Older snapshots can display their existing count panels.
- Rank words across the entire eligible vocabulary on the server so a term repeated in one post cannot crowd out a widely used term in the distinct-post view.

## Risks / Trade-offs

Partial weeks and empty periods can distort comparisons. Identify coverage dates, show gaps for absent denominators and compare adjacent weeks only when comparable. Limit example lists and reuse the shared post index to bound response size.
