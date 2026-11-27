## Context

The inference planner may return up to eight claims and four search queries. The historical claim was present in several cached plans, but the production plan used its last White House query on recent repairs.

## Goals / Non-Goals

Give every extracted assertion a chance to find directly responsive evidence in the existing retrieval stage. Preserve source quote validation and reuse completed reviews. Keep the harm rubric and existing source requirements.

## Decisions

Use each extracted assertion as a short search query and append the planner's complementary queries. Deduplicate exact normalized queries. Share search results across batch items as before. Rotate through query results before allocating additional page fetches to a query. When the evidence character budget requires shortening, prioritize passages matching the corresponding search terms. Use a new evidence cache key while retaining valid cached plans.

For an observed first-party Trump post, search each unresolved claim again for official records and human fact checks. Assess up to three retrieved sources per claim in one compact inference call using local passage IDs. Document whether the search settled the assertion, left it inconclusive, or was interrupted. Direct contradiction requires attributable evidence. The second pass preserves the initial content-harm findings.

A narrowly scoped saved review revision will attach the National Park Service's documentation to the construction date, distinguish the start from completion, and retain the original review and other claim assessments.

## Risks / Trade-offs

Additional queries can increase search work on multi-claim posts. Existing deadlines, source limits, shared batch searches, and one additional inference call for unresolved presidential claims bound the cost. Evidence gaps remain explicit if the retrieved pages cannot establish the assertion.
