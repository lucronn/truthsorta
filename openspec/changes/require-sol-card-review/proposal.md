## Why

Earlier providers can miss an assertion or misread who said something. Readers need an independent review of the whole card before the evidence and scores enter the published archive.

## What Changes

- Require GPT-6.2 Sol in fast mode to examine each model-produced post or reply and every subsequent research revision.
- Allow the reviewer to correct the card and request source passages for missing context.
- Keep drafts private and reuse them if the reviewer or source retrieval is temporarily unavailable.

## Capabilities

### New Capabilities

- `card-final-review` covers independent editorial review before publication.

## Impact

The synchronous review endpoint, durable worker and saved research revision writers share the gate. Historical reads and offline grade calculations retain their current behavior.
