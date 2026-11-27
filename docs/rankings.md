# Top 20, with receipts

`GET /rankings` reads the local saved-review corpus (or forwards through the existing relay). It returns `untruthful_posts`, `harmful_posts`, `commenters`, `coverage`, `methodology`, `scope`, and `generated_at`. Each list contains at most 20 entries with the item, parent if applicable, completed review, rank, factuality points, claim counts, and avatar availability. No search, Truth request, model request, queue submission, or result-cache write happens when reading rankings.

“Most untruthful” orders Trump posts by the existing sourced factuality risk, on a 0–60 scale: disputed claims start at 30, mixed claims at 20, and each additional distinct claim has half the weight. This is a ranking metric, not a percentage of false statements. Unverified claims do not add falsehood points. Ties use combined harm and then descending numeric item ID.

“Most harmful” orders posts by their existing combined harm policy (0–100), then factuality risk and item ID. The commenter list uses the same order, keeps one entry per account, and displays that account's highest-scoring qualifying comment. Counts of other harmful comments do not inflate the score. It assesses the displayed content, not the author's personality.

Only unchanged, completed reviews qualify. Routine replies, no-harm comments, missing/invalid reviews, unknown commenters, and comments outside observed Trump threads are excluded. Coverage gives observed and reviewed item counts, excluded reviews, unique qualifying commenters, and the date range of observed posts. This is a sampled saved corpus, never an all-time or platform-wide claim. Opening additional threads grows the sample through the normal first-100-comment flow.

Public display metadata is retained during normal feed/thread ingestion. Older canonical inputs can recover the original handle and text; missing pictures use initials. To backfill compatible metadata from an existing feed/thread capture without changing canonical inputs or saved reviews:

```sh
.venv/bin/python scripts/import-review-cache.py --metadata-only /path/to/saved-feed.json /path/to/saved-thread.json
```

Only matching IDs, text, author attribution and media are accepted. The importer is offline. Upstream raw payloads and HTML are omitted from stored display metadata.

The reader's **Top 20** view has three tabs, an explanation of the ordering, coverage counts, and refresh that reads saved data only. Each result opens the normal review with claim evidence and citations. On a direct `#top20` visit, the feed is not fetched or submitted for scoring.

Cards show the score, verdict, source text and claim counts first. “Why it ranks here” is collapsed by default. In the review, score explanations and extended findings also start closed; the score shortcut opens the relevant panel. These disclosure controls reveal saved text without any request or new scoring.

Review cards show `CLAIM:` followed by the relevant original passage, retaining the exact characters and negation. Local alignment handles word-form changes and adjacent sentence context, requires numeric anchors, and rejects competing matches. Pronoun-led claims can offer “Preceding context” as a closed disclosure. A saved paraphrase is labeled “Reviewed assertion” separately. If a passage cannot be reliably aligned, the assertion is labeled as a paraphrase with “Read original text” opening the single shared original viewer; the entire post is never substituted as a claim quote. Image-only interpretations are labeled explicitly, and unmatched claims on captions with images disclose that the image may be the source. Neither is advertised as a verbatim transcript. These presentation changes reuse saved reviews without inference, regrading or cache writes.
