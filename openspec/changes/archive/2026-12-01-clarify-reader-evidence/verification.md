# Release verification

## Reader

On December 1, 2026, headed Chrome opened the public feed, bookmarks, a saved post, its review, all three Hall of Claims tabs, Weekly recap and About at 390 and 1440 pixels wide. All 18 checks rendered without horizontal overflow or a page error. The home check fetched ten posts from the live feed. The browser used saved-review lookups throughout the audit.

At 390 pixels wide, the first feed card occupied 579 pixels vertically, down from 791. The saved post occupied 984 pixels, down from 1,139. The recap occupied 665 pixels, down from 1,021. Full original wording, citations, sharing and the detailed score remained available. Empty weeks share a disclosure that preserves their date ranges.

The production build passed 154 desktop and mobile browser tests for navigation, saved replies, passage controls, sharing, guess disclosure, accessibility and area-specific review behavior. Additional layout checks covered a 320-pixel viewport, landscape and 200% text.

## Saved reviews

A read-only replay used 54 distinct records from a snapshot containing 13,088 saved source reviews. It preserved all 54 numeric scores and original source-check timestamps. The counts below refer to items with at least one supported scripture comparison.

- The 20 highest-harm posts went from 9 comparisons to 18, using 10 different passages.
- The 20 ranked replies went from 17 comparisons to 20, using 9 different passages.
- The first 20 posts in Has Claims went from 3 comparisons to 9.
- The 20 posts in Pravda went from 9 comparisons to 17.

The Minnesota post at 93/100 now connects collective blame and the misleading comparison to James 2 and John 7. The climate post at 77/100 connects the handling of the source to 1 Thessalonians 5:21. [Minnesota review](https://truthsorta.com/#post-117662311303966632) · [Climate review](https://truthsorta.com/#post-117667276373895254)

The condolence post links to the source confirming its factual assertion and pairs the author's expression of sympathy with Romans 12:15. Its assessed zero reflects the subsequent source audit. The reviewer’s original source-access limitation is still available in the detailed review. Two photo controls remained outside Has Claims and received no scripture judgment. [Condolence review](https://truthsorta.com/#post-117700895991045318)

505 backend tests passed. Cases include quoted criticism, independent endorsement, unsupported campaign attribution, partial evidence, missed saved-cache bindings, factual chart captions, ordinary media descriptions, and the denominator used for weekly averages.

## Production

Both public hostnames served the release. The JavaScript and CSS matched the tested build byte for byte. Each Hall category returned 20 entries, the claims filter returned 20 qualifying posts, and every post returned by High Harm had an attributable score in the high or critical band. Mobile Chrome opened the Minnesota post's highlighted passage, displayed details for the selected 104 characters and exported a 273,185-byte PNG receipt. The implementation is open for review in [pull request 2](https://github.com/lucronn/truthsorta/pull/2).

The first activation rolled back when a normal systemd API restart also restarted its dependent warmer. The scoped API restart preserved the running warmer. Its saved checkpoint subsequently advanced with 10,007 tracked items. [Release instructions](../../../../docs/deployment.md)
