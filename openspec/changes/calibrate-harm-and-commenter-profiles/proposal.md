# Proposal

## Why

Adding content, factuality risk and reach pushes many distinct reviews to 100. Readers also need to see a commenter's other reviewed replies across threads.

## What Changes

- Give identified racism and violence the highest severity band. Require independent visual support for a call to violence before awarding 100.
- Derive grades from existing evidence and show each applied contribution.
- Link commenter identities to paginated TruthSorta profiles built from archived harmful replies.

## Capabilities

### New Capabilities

- `harm-grading` sets evidence requirements for upper scores.
- `commenter-profiles` exposes a public reader view of harmful replies by account.

## Impact

The API, review prompts, offline regrade, rankings and shared reader cards use the new policy. Profile reads use the existing SQLite archive.
