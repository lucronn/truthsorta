# Design

## Context

TruthSorta serves a single hash-routed reader. Feed and saved review requests can fail independently.

## Goals / Non-Goals

Keep the feed compact and make the primary action discoverable across card sizes. Use the existing evidence, scores and first-party assets.

## Decisions

Use site-wide share metadata and a route-specific document title. Give the common review control a short mobile label. Keep score definitions in About. Identify the sample for recap percentages and missing observations. Preserve the cursor that failed for each feed query and restore focus after navigation.

## Risks / Trade-offs

Small screens and enlarged text can crowd the author line. Verify the shared card on narrow screens. Test direct links and failures as well as the standard path.
