# Design

## Context

The normal warmer looks after recent threads. Historical presidential posts need independent, bounded pagination and the same publication checks as new posts.

## Goals

Preserve the archive boundary, selected IDs and progress across interrupted requests. Keep reviews attributable to the original post. Show which posts and claims contribute to each statistic.

## Decisions

Advance using the feed's raw cursor so pages containing reposts or replies can be crossed. Checkpoint the selected IDs before submission and reuse the durable review queue. Restrict any additional workers to the selected post IDs. Count each current compatible published review once. Count only evidence-qualified harm scores and attributed, eligible factual claims. Separate unresolved outcomes from sourced verdicts. Remove author identity tokens and signature text only on the word-statistics path.

## Trade-offs

Review completion depends on source availability and existing provider limits. Older reader clients can continue reading the existing weekly statistics.
