# Proposal

## Why

The December 9 production audit found 26 reader-facing issues across 13 sections. A factuality label can imply more than its evidence establishes, a page-local search can hide archived posts, and the most prominent score on Pravda measures harm while the order reflects factuality. Readers also lose context while navigating, bookmarking and sharing.

## What Changes

- Search and filter the same saved archive. Preserve navigation state, bookmark snapshots and links to specific post or reply reviews.
- State what the evidence actually supports. Connect ratings directly to their details, deduplicate citations, pair images with transcripts and preserve complete qualifications in receipts.
- Explain ranking measures, ties and sample populations. Make recap periods, denominators and underlying examples explicit.
- Clarify game eligibility, thread coverage, scripture methodology and the two public API documentation views.

## Capabilities

### New Capabilities

- `archive-reading` covers archive discovery, navigation, availability and independent share links.
- `editorial-comparisons` covers ranking, statistical samples and API reference navigation.

### Modified Capabilities

The existing reader-evidence requirements continue to apply. The additions concern how readers find, compare and share those findings.

## Impact

The React reader, image renderer, read-only archive queries, editorial statistics and FastAPI schema change. Existing identifiers, stored reviews, quotas, background jobs and legacy feed clients must continue to work. New behavior is exercised with saved fixtures and browser journeys.
