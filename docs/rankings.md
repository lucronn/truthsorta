# Hall of Claims

`GET /rankings` reads the local saved-review corpus (or forwards through the existing relay). It returns `untruthful_posts`, `harmful_posts`, `commenters`, `coverage`, `methodology`, `scope`, and `generated_at`. Each list contains at most 20 entries with the item, parent if applicable, completed review, rank, factuality points, claim counts, and avatar availability. No search, Truth request, model request, queue submission, or result-cache write happens when reading rankings.

When `commenters_next_cursor` is present, pass it to `GET /rankings/commenters?cursor=…` for the next 20 accounts. Append `items` in rank order and follow `next_cursor` until it is null. If the API returns HTTP 409 (`rankings_changed`), reload `GET /rankings` to restart with the current order.

The production reader refreshes the shared list in the background every three minutes. Method shows its generation time. The refresh button requests a fresh calculation with `GET /rankings?refresh=true`. Concurrent refreshes share one calculation.

**Pravda** orders Trump posts by sourced factuality risk on a 0–60 scale. Disputed claims start at 20 points and mixed claims start at 10. Public stakes, matched passages and linked harm can add points. A single claim contributes up to 30 points, or five for an incidental error. Each additional distinct claim has half the preceding weight. Unverifiable claims contribute zero points. Equal risk scores are ordered by higher combined harm, then by descending numeric post ID.

**Harmful posts** orders posts by combined harm on a 0–100 scale. Equal harm scores are ordered by higher factuality risk, then by descending numeric post ID. **Commenters** uses the same order for replies and keeps the highest-scoring qualifying reply per account. The displayed score belongs to that reply. The list header shows how many qualifying accounts the displayed accounts were drawn from. A pattern across the account’s reviewed replies has its own field in the review.

Only unchanged, completed reviews qualify. Routine replies, no-harm comments, missing/invalid reviews, unknown commenters, and comments outside observed Trump threads are excluded. Coverage gives observed and reviewed item counts, excluded reviews, unique qualifying commenters, and the date range of observed posts. This is a sampled saved corpus, never an all-time or platform-wide claim. Opening additional threads grows the sample through the normal first-100-comment flow.

Public display metadata is retained during normal feed/thread ingestion. Older canonical inputs can recover the original handle and text; missing pictures use initials. To backfill compatible metadata from an existing feed/thread capture without changing canonical inputs or saved reviews:

```sh
.venv/bin/python scripts/import-review-cache.py --metadata-only /path/to/saved-feed.json /path/to/saved-thread.json
```

Only matching IDs, text, author attribution and media are accepted. The importer is offline. Upstream raw payloads and HTML are omitted from stored display metadata.

The reader accepts `#hall-of-claims` and the earlier `#top20` link. The selected tab and editorial tag are shareable, for example `#hall-of-claims?tab=harmful&tag=repeat-claim`. The filter shows the number of matching entries in that tab. Filtered cards keep their original ranks. Longer lists include a rank selector that moves keyboard focus to the selected card. Method includes coverage counts, the date range and the full commenter glossary.

Cards lead with the metric used to rank the item, followed by the verdict and original wording. Pravda shows factuality risk first and harm second. Tied harm scores show the factuality points used to order them. The harm and factuality actions open the corresponding review sections. Review & sources opens the overview. “Why it ranked” gives the position, the ordering metric and any tie-break. The harm rationale and claim tally appear in their own sections. A Latin term in a commenter review has its English translation alongside it.

Review cards show `CLAIM:` followed by the relevant original passage, retaining the exact characters and negation. Local alignment handles word-form changes and adjacent sentence context, requires numeric anchors, and rejects competing matches. Pronoun-led claims can offer “Preceding context” as a closed disclosure. A saved paraphrase is labeled “Reviewed assertion” separately. If a passage cannot be reliably aligned, the assertion is labeled as a paraphrase with “Read original text” opening the single shared original viewer; the entire post is never substituted as a claim quote. Image-only interpretations are labeled explicitly, and unmatched claims on captions with images disclose that the image may be the source. Neither is advertised as a verbatim transcript. These presentation changes reuse saved reviews without inference, regrading or cache writes.
