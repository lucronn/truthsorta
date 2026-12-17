# Design

## Context

The saved rankings snapshot selects one reply per account, then discards everything beyond the first twenty. The mobile feed puts a persistent batch size under its brand.

## Goals / Non-Goals

Enable continuous ranking and accessible navigation. Preserve post ranking categories, criteria, full text, and saved evidence.

## Decisions

Keep the initial response compatible. Use a cursor tied to the saved ordering and serve small commenter pages. Append to the current list and keep rank jumps, counts, and review navigation in sync. Use shared spacing and typography across layouts.

## Risks / Trade-offs

Rankings can change while readers scroll. Preserve the displayed list on a stale cursor and offer a fresh start. Check small viewports with long account names and four-digit ranks.
