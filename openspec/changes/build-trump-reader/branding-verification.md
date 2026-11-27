# TruthSorta branding verification — 2026-11-26

Task 3.6 renames the visible product to TruthSorta with “Truth. With an asterisk.” and “Because all caps isn’t evidence.” The frontend uses a new wordmark, asterisk favicon/mobile icon, header/sidebar/about/footer copy, browser metadata and package name. API documentation now reads “TruthSorta API.” Source-platform attribution, assessment explanations, saved-post keys, scoring/cache identities and deployment/service identifiers are preserved.

- Production frontend build and TypeScript checking passed.
- Browser checks passed at desktop 1440×1080, tablet 1024×900, mobile 390×844 and narrow 320×700 using existing offline API fixtures. Checks covered title, visible name/tagline, completed fixture feed rendering, wordmark fit, about dialog opening/closing and no horizontal overflow or JavaScript exceptions.
- Desktop/mobile screenshots were visually inspected; screenshots remain ignored under `data/preview/truthsorta-*.png`.
- No stale product labels or old logo/icon references remain in the active frontend. The new SVG parses successfully.
- The supervised local API restarted gracefully; proxied OpenAPI shows the new title, and both preview services and the API proxy are ready.
- Strict OpenSpec validation passed. No new Truth/provider calls were made by the branding checks and no production deployment was performed.
