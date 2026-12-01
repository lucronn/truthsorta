# Design

## Context

The deployed service composes review responses from saved claims, source links, checked passages and harm findings. Follow-up evidence may be newer than the original overall summary. One React reader serves the feed, bookmarks, rankings, saved post URLs and weekly recap.

## Goals / Non-Goals

Retain full original text, saved scores, passage interactions, downloadable receipts, claim provenance and an accessible mobile layout. Keep the existing provider and persistence setup.

## Decisions

Use a shared reading of the best available evidence across the card, detail view and image. Retain a plain description for incidental content and the precise limitation for unassessed material. Separate the cited factual finding from the interpretation of rhetoric. Select New Testament passages from an attributed text according to what the author actually said and how the saved evidence bears on it.

## Risks / Trade-offs

More aggressive matching can wrongly attribute quoted speech or turn legitimate risk warnings into accusations. Exercise counterspeech, uncertain and constructive cases alongside the production examples. Compact layouts must retain explanations, source access, full statements, focus order and tap targets.
