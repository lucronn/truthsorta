# Design

## Context

The copy is embedded in React components and HTML metadata. See the proposal for the editorial goal. The user's existing instructions authorize deployment and review submission; the current hosting, providers, and stored reviews remain in place.

## Decisions

Edit interface prose in place. Preserve short functional labels, exact quotations, numbers, uncertainty, and scoring semantics. Remove redundant slogans instead of replacing every slogan with another line of text. Keep explanations collapsed by default.

Update existing test selectors only where a visible control's label changes. Use the existing fixture-based browser suite and a production smoke check; this reversible copy edit needs no new unit tests or backend review processing.

## Risks and release

Longer prose may wrap on small screens, so inspect the feed, rankings, and review dialog at desktop and mobile widths. Build through the existing release helper, deploy to the linked project, and verify truthsorta.com. The previous production deployment remains available for rollback.
