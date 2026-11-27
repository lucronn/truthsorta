# Proposal

## Why

The reader currently displays a content harm score independently of its sourced fact check. The user wants factuality to contribute to harm, with an explanation of that contribution and reuse of saved scores.

The first composition policy only counted the strongest claim and had no explicit speaker-role adjustment. The user now requests cumulative, context-sensitive grading of current saved readings, including uncertainty and the President's authority and potential audience, without repeating evidence collection or model analysis.

## What Changes

- Compose the reader's harm score from content harm and a bounded, evidence-based factuality contribution.
- Show the component scores, cited claims, and calculation on hover and in the detail dialog for posts and comments.
- Persist composed scores without invalidating or repeating existing paid assessments.
- Clearly identify provisional content-only scores and retain a complete saved assessment when a recheck fails.
- Regrade saved claims with diminishing cumulative weights, a documented presidential-influence adjustment and explicit evidence gaps. Preserve all source verdicts, citations and original check dates; new numerical grades are transparent application policy, not measurements of realized harm or calibrated probabilities.

## Capabilities

### New Capabilities

- `factuality-aware-harm`: Evidence-based harm composition, transparent presentation, and durable reuse.

### Modified Capabilities

None; existing reader and analysis changes have not been archived into main specs.

## Impact

The `/review` response gains component metadata and its `harm` represents the combined score. Lower-level `/score` endpoints remain reusable content assessments. Backend review integration, response models, reader UI, tests, and documentation change. No additional provider calls, dependencies, deployment, or credential changes are required.
