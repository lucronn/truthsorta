## Context

The browser must queue incoming posts before knowing whether they have a completed score. The backend already supports OpenAI for observed work, with a default daily application ceiling, persisted rate limits, and shared review cache fences.

## Goals / Non-Goals

**Goals:** Queue and poll posts behind the scenes, retain valid zero and historical scores, try OpenAI on free quota faults, and surface its actual retry deadline.

**Non-Goals:** Change models or credentials, refresh completed grades, or bypass an OpenAI limit.

## Decisions

- Filter the Home view by numeric harm and a completed fact review. Keep saved scores during refresh, and use a feed-level progress state when every loaded score is pending.
- Permit the enabled fallback to operate without an application daily ceiling by default for missing work. Keep explicit daily settings, the existing per-minute guard, and provider retry limits. Keep a separate default ceiling for optional claim research via the shared counters.
- Route batch quota failures directly to OpenAI. Track provider-specific retry states and reconsider existing free waits when the fallback policy changes. Prioritize missing reviews ahead of optional saved-gap research.

## Risks / Trade-offs

The enabled paid route can spend more than the former default daily ceiling. Browsing Home still queues missing work within the existing observed-item scope, and the configured pacing and provider limits govern calls.
