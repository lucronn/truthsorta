# Proposal

## Why

TruthSorta's repeated slogans and clipped sentence fragments distract from the posts and their reviews. The user wants natural, connected explanations throughout the reader.

## What Changes

- Replace promotional taglines, ranking jokes, and review-dialog slogans with descriptive copy.
- Join related explanatory sentences where that improves readability and remove redundant branding text.
- Update page metadata, reader documentation, and existing browser-test selectors to match.

## Capabilities

No functional requirements change. This is an editorial pass, so this change explicitly skips delta specs.

## Impact

Reader copy and documentation only. Preserve original posts, quoted claims, saved assessments, score calculations, citations, and collapsed explanations. Build and run the existing offline browser checks, then deploy to the existing Vercel project and update the open review PR under the user's standing release authorization.
