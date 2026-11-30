## Context

The reader already retains prior review results during refresh and stores observed public item metadata and evidence in SQLite. The Home filter remains dependent on the saved numeric score and fact review.

## Decisions

- Keep search and feed refresh in the feed header area. Separate scoring maintenance into methodology. Use a single status bar for loaded-page review coverage. Use CSS grid for desktop marginalia and ordinary document flow on narrow screens.
- Hide all assessment controls, overlays, and passage-level review colors on unrevealed Home cards while guessing. Render the actual score only after reveal. Preserve a deliberate reveal without guessing. Map a five-position slider to the saved harm levels. Store the first guess per post and browser identifier in SQLite, with a post-specific digest and an atomic upsert. Only aggregate level counts and the submitter's own selected level leave the API.
- Store attributed screenshot text with the existing vision review. Copy visible text into separate speaker blocks, keep uncertain spans marked, and reuse saved grades. The reader aligns claims to the transcript only when it finds a single readable passage. Older reviews can acquire a transcript through an explicit recheck.
- Prioritize highlighted text supporting identified harm in harm-ranked cards. Match the saved excerpt to the original text and highlight the matching passage in the full text. Apply the documented quotation correction to the exact reviewed item revision before composing its score and Scripture comparison.
- Lay out the original wording on a local canvas at a readable type size. Include the source, share through the native file picker when supported, and provide a download fallback.
- Add a read-only editorial snapshot from saved canonical Trump post rows. Aggregate eight UTC weeks ending at the newest dated observation. Label theme counts as post counts and uppercase words as mentions. Break week gaps explicitly.
- Link earlier substantive saved assertions with matching normalized wording, including explicit auxiliary negation. Identify opposing verdicts when both have cited sources. A strict strong-wording match with shared lead terms, numbers and polarity flags may indicate a related claim. Tie tags to auditable signals. Read linked post and review in an archive route even if the feed page has never loaded them.
- Count up to twelve recurring terms from the recap's saved post text, including posts awaiting review. Reuse the editorial topic vocabulary, recognize tracked political labels, and admit additional names with mid-sentence capitalization in at least two posts. Rank by mentions after normalizing case and possessives and filtering filler, links, and handles.

## Trade-offs

The matching rules favor precision and will miss loose paraphrases and implicit contradictions. Weekly trends describe the reviewed sample. Long originals may need multiple images to remain readable.
