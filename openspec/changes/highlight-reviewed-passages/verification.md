# Verification — November 27, 2026

Implemented and active in the local reader at `http://127.0.0.1:5173/`. No production deployment, backend changes, provider requests, new source lookups or credential changes.

## Automated checks

- Frontend TypeScript/Vite production build passed: 1,595 modules.
- Complete desktop/mobile Playwright suite: **72 passed**. Includes faithful quotation and text reconstruction, overlap, uncertainty, severity basis, image/ambiguous exclusions, scoped citations, hover persistence, touch/keyboard activation, Escape/outside-click dismissal, focus trapping/restoration, long-text expansion, links, bookmarks, comments, rankings and existing reader behavior.
- After a final hover quote-clipping adjustment, the build and all **8 passage interaction checks** passed again. The preview now clips its inner text to exactly three lines without leaking part of a fourth line; the pinned dialog keeps the full original passage.
- Strict OpenSpec validation passed.

## Live cached data

Ignored evidence and screenshots are in `data/passage-highlights-check/`.

- Tested real saved post and commenter cards at **1440×1080**, **390×844** and **320×720**. The long Thanksgiving post displayed seven highlighted passages spanning harassment, hate/exclusion and unresolved evidence. A saved commenter passage correctly showed its related harassment, misinformation and factuality information together.
- Original passages remained verbatim; panels showed only matched findings/claims. Desktop hover remained readable when the pointer moved into the panel, and tap opened the focused dialog. No page errors, document overflow or passage-body horizontal overflow occurred. Dialogs stayed within each viewport.
- Each direct Top 20 visit made only **one GET /api/rankings**. Hovering, opening, closing, expanding and switching to saved commenters made **zero additional API requests**. External images were blocked for these layout checks. A final desktop hover check confirmed the explanation starts within the preview viewport and the quoted-text preview occupies exactly three lines.
- Fingerprints of all **529** existing result payloads, generations and completion dates were identical after verification; **zero** result rows were added or changed.

## Meaning and limits

Harm shading inherits the saved item's content-harm level; it is not a new numerical sentence score. Gold distinguishes disputed from mixed evidence, while slate and dashed marks retain uncertainty. Exact unique text excerpts and conservatively aligned claims supply the highlights. Image-only, ambiguous or unmatched evidence does not color unrelated text, and unmarked text is not certified accurate or safe. The existing whole-item review remains available.

## Rounded passage refinement

Each passage now has one rounded, bordered container, including its embedded links. The production build and all 8 passage interaction checks passed. Live cached-data checks at 1440, 390 and 320 pixels wide showed seven separate containers, including consecutive identical slate gradients with 6-pixel gaps. No document overflow occurred, and passage-specific dialogs opened at every size. Screenshots are under ignored `data/passage-pill-check/`; verification allowed only the existing rankings lookup and made no review requests.
