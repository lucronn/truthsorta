# Design

## Context

The reader already has a saved archive, identity-bound review results, source URLs, rank components and receipt pagination. The audit used the December 6 reader and the December 9 archive. Changes reuse the saved evidence so visitors and background workers can continue using the same archive.

## Goals / Non-Goals

Keep the first reading layer compact. A metric, its unit, a necessary qualification and a way to inspect it belong together. Methodology, repeated sources, longer explanations and sample details belong in disclosures. Preserve full original wording, keyboard and touch access, exact scripture, restrained color intensity and the existing factuality scale.

## Decisions

- Filter normalized original or transcribed wording, media presence and current eligible stored reviews before numeric-ID keyset pagination. Use the existing cache and avoid upstream requests on archive reads.
- Use explicit hash destinations for filters, rankings, review sections and replies. Keep per-route browser state, bookmarks and offline snapshots compatible with historical records.
- Derive scoped badges and receipt copy from the same saved findings. Reference each source once per reading surface and keep the associations for every claim. Place each transcript with the actual numbered attachment.
- Attach rankings and statistics to the quantities they measure. Reuse selected archive items as evidence behind breakdowns and terms, and disclose missing or partial periods.
- Group the existing API operations in the shared OpenAPI definition. Preserve public responses and give health a typed object example.

## Risks / Trade-offs

Cached reviews may predate structured fields. Missing information should reduce the scope of a displayed conclusion. Bookmark snapshots may reach browser storage limits. Prefer evicting older review snapshots to losing saved originals. Regressions are most likely in browser history, duplicate IDs, tie displays, stale requests and pagination with active filters.
