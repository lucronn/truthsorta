# Design

## Context

Stored source reviews, including the final review signature, are durable. The reader and Hall derive public grades from those records.

## Goals / Non-Goals

Calibrate the upper range for posts and replies, reuse saved evidence and keep author navigation within the reader. Profiles cover the archived sample of reviewed replies.

## Decisions

- Grade attributable findings. Reserve 100 for a high-confidence call with a separate, explicitly linked visual cue. Apply diminishing marginal points at the upper end and show the contributions that actually count.
- Version the derived grade so an offline pass can populate new scores and check them against recomputation.
- Use stable account IDs across display-name and handle changes. Resolve legacy handles only where attribution is unambiguous. Reuse the Hall's public eligibility checks and the reader's card and review components.

## Risks / Trade-offs

Older assessments may lack evidence linking an image to a call. These remain below 100. An ambiguous handle can leave older replies outside an ID-based profile.
