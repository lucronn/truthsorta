## Context

The reader already retains prior review results during refresh and stores observed public item metadata and evidence in SQLite. The Home filter remains dependent on the saved numeric score and fact review.

## Decisions

- Keep search and feed refresh in the feed header area. Separate scoring maintenance into methodology. Use a single status bar for loaded-page review coverage. Use CSS grid for desktop marginalia and ordinary document flow on narrow screens.
- Hide all assessment controls, overlays, and passage-level review colors on unrevealed Home cards while guessing. Render the actual score only after reveal. Preserve a deliberate reveal without guessing.
- Generate the PNG locally with canvas and a stable layout. Include a clearly abbreviated excerpt if necessary, forgo remote images, and offer the original link separately.
- Add a read-only editorial snapshot from saved canonical Trump post rows. Aggregate eight UTC weeks ending at the newest dated observation. Label theme counts as post counts and uppercase words as mentions. Break week gaps explicitly.
- Link earlier substantive saved assertions with matching normalized wording, including explicit auxiliary negation. Identify opposing verdicts when both have cited sources. A strict strong-wording match with shared lead terms, numbers and polarity flags may indicate a related claim. Tie tags to auditable signals. Read linked post and review in an archive route even if the feed page has never loaded them.

## Trade-offs

The matching rules favor precision and will miss loose paraphrases and implicit contradictions. Weekly trends describe the reviewed sample. Receipt excerpts truncate long prose and reference the full public source.
