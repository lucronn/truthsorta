# Verification

Implemented and activated in the local preview only. Production, Kali, tunnels, credentials and provider configuration were not changed.

## Automated checks

- `.venv/bin/python -m pytest -q`: **312 passed**. Existing Starlette/httpx deprecation warning only.
- After the final metadata guard/preservation adjustment, the ranking and registry subset passed again: **13 passed**.
- `bun run --cwd web build`: passed, 1,592 modules built.
- Desktop/mobile Playwright suite: **44 passed**. Covers exact source wording, preserved denial context, separate paraphrases/image interpretations, long original text, accessibility, ranking navigation, source dialogs, empty/errors, saved-only refresh, and existing reader behavior.
- An earlier browser run had one interrupted pending-comment case while the development server hot-reloaded edited files; the complete uninterrupted final run passed, including that case on both viewports.
- `openspec validate readable-reviews-and-rankings --strict`: valid.

## Live local evidence

Ignored evidence is in `data/ranking-check/`.

- SQLite backup taken before metadata backfill; hashes of all **434** existing result payloads remained unchanged after activation.
- Existing feed/thread captures supplied compatible display metadata. A separate bounded public-profile lookup attempted five missing pictures and saved three. Two unavailable profiles retain the initial-avatar fallback. This did not scrape posts/comments or call a model.
- The saved sample contains **26/26 reviewed Trump posts**, **18/19 reviewed comments**, **13 qualifying posts** in each post list, and **5 unique qualifying commenters**. One missing/unusable review is excluded. The UI discloses the sample and actual list sizes instead of padding to twenty.
- `GET /rankings` returned 200 in **159 ms** during the recorded check. Reader and Vite API proxy returned 200.
- Live browser checks at 1440×1080 and 390×844 rendered all 13 post results and five commenters, opened the actual saved review, and found no page errors or document/dialog horizontal overflow.
- Each direct `/#top20` browser visit made exactly **one GET /api/rankings**. No feed request, source recheck, queue submission, or inference request occurred. Public avatar image loads were allowed; unrelated external media was blocked during this verification.
- Public original text, sources, saved check dates and scores remain available in the normal review dialog. Rankings derive grades from saved evidence without writing result rows.

## Limits

These are rankings within the observed saved sample, not a census of Truth Social or all historical Trump posts. Mixed evidence is weighted by the existing explicit policy; unverified claims do not receive falsehood points. Original image wording cannot be guaranteed from old model interpretations, so those are labeled as interpretations. No successful reviews were regenerated to add quotation labels or rankings.

## Concise defaults refinement — November 27

- The score rationale, arithmetic and category explanations now share one closed panel. “Why this score” opens it directly and focuses its disclosure control. Harm findings, limitations, fact-check reasoning, per-claim explanations and ranking reasons start closed as well.
- Scores, verdicts, takeaways, claim counts, verbatim passages, source links and essential uncertainty remain visible. Hover previews omit formula/rationale paragraphs, long feed briefs use two-line previews, and the ranking banner is shorter.
- Existing browser scenarios were updated to exercise closed defaults, keyboard and touch expansion, preserved source access, reopening with concise defaults, and zero new requests on disclosure.
- The complete updated desktop/mobile regression suite passed: **44 tests**. OpenSpec strict validation passed.
- The frontend production build passed. Live cached checks at 1440×1080, 390×844 and 320×720 showed visible scores, hidden rationales and zero initially expanded panels; the score shortcut opened the explanation correctly. There were no document/dialog horizontal overflows or page errors.
- Each live navigation made only `GET /api/rankings`; expanding score and fact explanations made zero additional requests. External media was blocked during these layout checks. Evidence and screenshots are in ignored `data/concise-review-check/`.
- Changes are limited to the frontend, browser checks and documentation. No backend restart, scoring change, reprocessing, new source lookup or production deployment was needed.

## Accurate claim passages refinement — November 27

- Reproduced the reported claims 6 and 7 from saved item `117683512952489451`. The 2,693-character post is retained as a public-text regression fixture, with no credentials or new upstream lookup.
- Local alignment now handles word-form changes, acronyms and adjacent sentence context. Those two cards quote distinct verbatim source sentences of **284** and **310** characters. The pronoun-led seventh passage offers its preceding sentence in a closed “Preceding context” disclosure.
- Unmatched assertions use an explicit paraphrase label and “Read original text,” which opens and focuses the one shared original viewer. They no longer repeat the whole post under a `CLAIM:` label. Captions with unmatched assertions do not imply that the image was definitely the source.
- Regression cases cover the actual reported paraphrases, attribution and negation, compound assertions, competing matches, repeated pronouns with different antecedents, dates/decimal values, partial-word matches, empty originals and image interpretations.
- Frontend production build passed. All Playwright checks passed on desktop and mobile: **20 quotation/ranking checks** and **36 existing reader checks**, **56 total**. Strict OpenSpec validation passed.
- Live saved-review checks at 1440×1080, 390×844 and 320×720 confirmed exact distinct passages, closed context/explanations, keyboard/touch expansion, original-text access and no document/dialog horizontal overflow or page errors. Screenshots and structured evidence are in ignored `data/claim-alignment-check/`.
- Each live visit made only one `GET /api/rankings`; disclosures made no additional requests. External media was blocked. All **519** saved result payload/generation/date fingerprints remained identical, with **zero** added or changed result rows. No source/model calls, regrading, backend changes or production deployment were required.
