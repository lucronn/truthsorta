# Design

## Context

Citations, evidence excerpts and research notes all refer to original claim positions.

## Goals / Non-Goals

Readers should see a consistent count and still be able to inspect the source record. A relevance decision carries no factual verdict.

## Decisions

Plan new checks using a counterfactual question about what a correction would change. Rank claims before seeing the verdict. Store archived relevance decisions separately by the original item and ordered claim text. Reuse the normal review and grading paths with a list of context indices. Filter at the point of counting, preserving evidence and original identifiers.

## Risks / Trade-offs

A biographical fact can be the basis for an allegation. Keep harm-linked details and independently consequential actions. Favor inclusion when uncertain. If the text or media changes, discard the old decision for that item.
