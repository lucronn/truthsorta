import type { ClaimResearch } from './types';

export function SearchDetails({ research }: { research?: ClaimResearch | null }) {
  if (!research) return null;
  const scope = research.scope;
  const queries = [
    ['Official baseline query', scope?.baseline_query],
    ['Counter-context query', scope?.counter_query],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]?.trim()));
  // Older hosted reviews saved the requested subject, not the engine's search terms.
  const subject = research.query?.replace(/^(?:search\s*:\s*)?(?:verify\s+)?/i, '').trim();
  if (!queries.length && !subject) return null;
  return <details className="explanation-panel passage-search-details">
    <summary>Search details</summary>
    <dl>
      {queries.length ? queries.map(([label, value]) => <div key={label}>
        <dt>{label}</dt><dd>{value}</dd>
      </div>) : <div><dt>Research subject</dt><dd>{subject}</dd></div>}
      <div><dt>Sources reviewed</dt><dd>{research.sources_reviewed}</dd></div>
    </dl>
  </details>;
}
