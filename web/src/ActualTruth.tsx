import { useId } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { factBrief, reviewReading } from './reviewStatus';
import { factualityColor } from './severity';
import type { Post, ReviewEntry } from './types';

export { factBrief };

const claimLabels = {supported: 'Confirmed detail', mixed: 'Evidence is mixed', disputed: 'Correction'} as const;

function Citations({ links }: { links: [string, string][] }) {
  return <ul className="actual-truth-sources" aria-label="Sources">
    {links.map(([url, label]) => <li key={url}>
      <a href={url} target="_blank" rel="noreferrer">
        <span>{label}</span><ArrowUpRight size={12} aria-hidden="true" />
      </a>
    </li>)}
  </ul>;
}

export function ActualTruth({post, entry, compact = false}: {post: Post; entry?: ReviewEntry; compact?: boolean}) {
  const title = useId();
  const review = entry?.result;
  const fact = review?.fact_check;
  const evidence = fact && factBrief(fact, review);
  const {note, imageInterpretation} = reviewReading(post, review);
  const framing = note?.kind === 'framing' || note?.kind === 'possible';
  const linked = framing && evidence ? evidence.checked.find(claim => note.claimIndices?.includes(claim.index)) : undefined;
  const ordered = linked ? [linked, ...evidence!.shown.filter(claim => claim.report !== linked.report)] : evidence?.shown;
  const conclusions = ordered?.slice(0, compact ? 1 : 2) ?? [];
  const cited = new Set(conclusions.flatMap(item => item.links.map(([url]) => url)));
  const showNote = note && !(note.kind === 'context' && note.claimIndices?.length && conclusions.length);
  const noteLinks = note?.sources.filter(source => !cited.has(source.url)).slice(0, 2)
    .map(source => [source.url, source.title] as [string, string]) ?? [];

  let gap: string | undefined;
  if (!fact) {
    gap = entry?.status === 'done' || entry?.status === 'error' ? 'A saved evidence report is unavailable.' : 'The evidence report is still being reviewed.';
  } else if (evidence?.unresolved && (conclusions.length || note?.kind !== 'limitation')) {
    const count = evidence.unresolved;
    gap = count + (count === 1 ? ' claim still lacks' : ' claims still lack') + ' a sourced conclusion.';
  } else if (!compact && (fact.fact_check_status === 'no_verifiable_claim' || fact.verdict === 'no_verifiable_claim')) {
    gap = 'The saved review identified no checkable factual claim.';
  } else if (!conclusions.length && !showNote) {
    gap = 'The saved evidence did not establish a factual conclusion.';
  }

  return <section className="actual-truth" aria-labelledby={title} data-testid="actual-truth">
    <header className="actual-truth-header"><h3 id={title}>The Actual Truth</h3></header>
    <div className={'actual-truth-body' + (showNote ? ' has-rhetoric' : '')}>
      {showNote && <div className="actual-truth-section actual-truth-rhetoric">
        <h4>{note.label}</h4>
        <p>{note.text}</p>
        {note.quote && (!compact || note.kind === 'context') && <p className="actual-truth-quote"><q>{note.quote}</q></p>}
        {!!noteLinks.length && <Citations links={noteLinks} />}
      </div>}
      {!!conclusions.length && <div className="actual-truth-section">
        {imageInterpretation && <h4>Image claim · reviewer interpretation</h4>}
        <ul className="actual-truth-facts" aria-label="Sourced findings">{conclusions.map(({index, verdict, report, links, score}) => <li key={index}>
          <p><strong style={{color: factualityColor(verdict, score, 30, 'darkInk')}}>{linked?.index === index
            ? verdict === 'disputed' ? 'Correction to this passage' : 'Evidence on this passage'
            : claimLabels[verdict]}</strong> {report}</p>
          <Citations links={links} />
        </li>)}</ul>
      </div>}
      {gap && <p className="actual-truth-gap">{gap}</p>}
    </div>
  </section>;
}
