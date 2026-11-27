# Proposal

## Why
The API has no reader interface, and its existing factuality output has no external evidence. Readers need a Truth Social styled Trump-only feed with immediate access to harm scores, explanations, and cited fact checks for posts and their first 100 comments.

## What Changes
- Add TruthSorta, a responsive React reader grounded in the locally archived Truth Social layout and Inter typography, with its own purple/teal wordmark, asterisk icon and dry, skeptical brand voice.
- Show only Trump's original posts, with pagination and up to the earliest 100 comments per thread; preserve incomplete-retrieval notices.
- Add progressive harm/fact review on every loaded post and comment, with hover details and accessible click/tap dialogs.
- Verify checkable claims through OpenAI Responses web search, expose actual source citations and check dates, and cache successes permanently with existing process-safe coordination.
- Include image harm assessment and cited factuality review for image posts; represent missing checks explicitly.
- Keep implementation and preview local. No production deployment, remote secrets, or service changes.

## Capabilities

### New Capabilities
- `trump-reader`: Trump-only feed, bounded chronological comments, responsive Truth-style UI, progressive review and accessible detail interactions.
- `sourced-content-review`: Durable per-item harm and source-backed factuality results, validated citations, image coverage, and honest failure states.

### Modified Capabilities
None. Existing API behavior remains compatible; these add new reader/review capabilities to the completed, unarchived API change.

## Impact
Adds `web/`, reader/review API routes, source-check models and provider requests. Extends account/media serialization and bounded comment pagination. Uses the existing SQLite cache, HTTP/1.1, OpenAI Terra configuration, and Vercel-to-Kali facade. Adds frontend build/browser test dependencies and local run documentation.
