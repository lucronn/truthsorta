## Shared timeline theme, December 4

All 184 desktop and mobile Chromium reader tests passed. The theme regressions also passed in iPhone-profile WebKit. At 320, 390 and 1440 CSS pixels, the feed, replies and Hall entries shared the page background and had a single one-pixel divider between adjacent rows. Review and passage dialogs stayed open through a theme change and fit each viewport.

Body text measured 20.04:1 contrast in light mode and 19.25:1 in dark mode. The previous reader and the new reader produced identical share images for the same saved review. Both production hostnames served the verified assets for `reader-theme-20261204T224501Z`.

A public Chrome session switched themes on archived post `117683194517889136` at desktop width and Hall comment `117656426938553387` at phone width. The page, card, header and navigation all measured `#ffffff` in light mode and `#08051b` in dark mode. Opening the review and switching back to light kept the dialog open.

## Simplified cards, December 4

Replayed the same saved items in the previous and updated production builds. At a
390 px viewport, Hall comment `117656426938553387` went from 790 to 560 CSS
pixels tall. Its 65-word original, interactive passages, 100/100 harm score
and Luke 6:27 quotation remained available. Archived post `117683194517889136`
went from 1,192 to 755 CSS pixels tall. Its source report opens from Review.
At 1,440 px, the same cards measured 373 and 474 CSS pixels tall respectively.

Eleven iPhone WebKit cases exercised bookmarked and archived posts, ranked
comments, distinct ranking reasons for the same item, missing and assessed
media, verified scripture, share receipts and hidden scores while guessing.
Closing a passage opened inside Review returned focus to its original wording.
The Chromium suite covered 174 desktop and mobile cases. Two desktop cases
timed out on the first pass and each passed twice against the same build with
the original timeouts. All 38 reader, ranking and editorial API checks passed.

Both production hostnames served the verified reader assets for
`reader-simple-cards-20261204T204952Z`. A public desktop browser opened the
ranking reason on comment `117656426938553387`. The mobile archive showed
“Judgement: Hell” on post `117683512952489451` and opened both its highlighted
passage and its full review. The background runner's heartbeat advanced after
the release.

## Earlier full post and comment cards

The feed, bookmarks, archived posts, inline replies and all three rankings use the same attributed original and sharing controls. Browser tests compare the entire body with the saved item and check that highlighted passages still open the corresponding finding. The image-only reply regression checks that the named target and saved finding appear in the separate review footer.

On the public reader, Chromium at 1440 px and WebKit at 390 px showed the complete 671-character ranked post and 1,115-character ranked reply. Both widths offered image sharing on all 34 visible Hall entries. Downloading the long reply produced a ZIP with two valid PNGs. The portrait export tests also check reading order across pages, screenshot attribution and concealment while guessing.

## Full comments and review notes

Compared all 20 saved commenter cards with the untouched source text at
1440, 390, and 320 px viewport widths. The first card displayed all 400
characters. Comment bodies use ordinary text containers with interactive
highlights and no excerpt label. Targets, fact checks, scripture, and
review actions sit in a labeled footer. Expanded context exposes the color
key, and the full review opens from the footer.

The browser regression for a long first comment also checks that the text
remains complete at 320 px and that its highlight opens the original
passage. A separate regression checks that comments retain the query
string in embedded links.

## Earlier judgment cards

Replayed the saved Renato Augusto review against the production build and the
local judgment-card build. At 1440 px, 390 px, and 320 px viewport widths, the
card height fell from 678 to 427 px, 752 to 508 px, and 889 to 577 px,
respectively. The original text, the highlighted passage, the 82/100 score, and
the named targets were preserved. The compact card shows “Judgment: HELL” and
one [World English Bible Classic quotation](https://ebible.org/eng-web/LUK06.htm#V27).
The full review retains Luke 6:27–28, 36–37 and the remaining comparisons.
The replay used saved data and made no upstream requests.

## Previous card verification

- 414 backend tests and 80 browser tests passed. Browser coverage includes keyboard disclosures, exact passage highlights, linked Scripture, named targets, and the complete review.
- Chrome captured the live `#ranked-item-117688978808767757` element at 374px and 1440px viewports. The desktop node measured 570 × 575 CSS pixels. Its high-resolution capture measured 1140 × 1152 pixels.
- The example showed undocumented immigrants and Muslims as the identified targets, one 69/100 harm score, and five disputed benefits assertions grouped under one Ephesians 4:25 row. The detailed review contained all five evidence entries and the expanded text included the original wording.
- The three teaching paraphrases were checked against [Matthew 25](https://bible.usccb.org/bible/matthew/25), [James 3](https://bible.usccb.org/bible/james/3), and [Ephesians 4](https://bible.usccb.org/bible/ephesians/4). The live capture made no new requests to analyze content.

## Earlier Vercel release

That release used facade `dpl_8XdrnEhLt1Y9uNV9Mproc5NFYutN`, following `dpl_HDb8y7u2zKDs53kMSX4Yjki7QcDi`. The release is included in the [TruthSorta review PR](https://github.com/lucronn/pentest/pull/2).
