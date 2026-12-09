import { useId } from 'react';
import { claimCoverage, factBrief, reviewedMaterial, reviewReading } from './reviewStatus';
import { factualityColor } from './severity';
import { ContextualRebuttal } from './ContextualRebuttal';
import { briefFinding, reportedScope, researchedVerdict } from './claimResearch';
import { SourceList, SourceRefs } from './ReviewSources';
import type { Post, ReviewEntry } from './types';

export { factBrief };

const claimLabels = {supported: 'Confirmed detail', mixed: 'Evidence is mixed', disputed: 'Correction'} as const;

export function ActualTruth({post, entry}: {post: Post; entry?: ReviewEntry}) {
  const title = useId();
  const review = entry?.result;
  const fact = review?.fact_check;
  const evidence = fact && factBrief(fact, review);
  const {note, imageInterpretation, scoreLimit} = reviewReading(post, review);
  const framing = note?.kind === 'framing' || note?.kind === 'possible';
  const linked = framing && evidence ? evidence.checked.find(claim => note.claimIndices?.includes(claim.index)) : undefined;
  const ordered = linked ? [linked, ...evidence!.shown.filter(claim => claim.report !== linked.report)] : evidence?.shown;
  const contextual = fact?.claim_research?.filter(note => note.rebuttal && fact.claims[note.claim_index]) ?? [];
  const contextualIndices = new Set(contextual.map(note => note.claim_index));
  const selected = contextual.find(check => note?.claimIndices?.includes(check.claim_index)) ?? contextual[0];
  const selectedClaim = selected && fact?.claims[selected.claim_index];
  const selectedPoints = selected && review?.harm_composition?.contributions?.find(claim => claim.claim_index === selected.claim_index)?.base_points;
  const remaining = selected ? 1 : 2;
  const conclusions = ordered?.filter(claim => !contextualIndices.has(claim.index)).slice(0, remaining) ?? [];
  const hasSharedGap = !!evidence && evidence.gaps.length > 1;
  const showNote = note && !(hasSharedGap && note.kind === 'limitation')
    && !(selected && (note.kind === 'limitation' || note.claimIndices?.includes(selected.claim_index)))
    && !(note.kind === 'context' && note.claimIndices?.length && conclusions.length);

  const gaps = evidence?.gaps.filter(({index}) => index !== selected?.claim_index &&
    !(showNote && note.kind === 'limitation' && note.claimIndices?.includes(index)));
  let gap: string | undefined;
  const pending = !fact && entry?.status !== 'done' && entry?.status !== 'error';
  if (!fact) {
    gap = pending ? 'Awaiting source verification.' : 'A saved evidence report is unavailable.';
  } else if (gaps?.length) {
    gap = claimCoverage(gaps);
  } else if (fact.fact_check_status === 'no_verifiable_claim' || fact.verdict === 'no_verifiable_claim') {
    if (reviewedMaterial(post, fact).available) gap = 'The saved review identified no checkable factual claim.';
  } else if (!conclusions.length && !showNote && !selected) {
    gap = 'Awaiting source verification.';
  }
  if (!gap && scoreLimit && ![selected?.rebuttal?.framing, showNote ? note?.text : undefined].some(text => text?.includes(scoreLimit))) {
    gap = scoreLimit;
  }

  return <section className="actual-truth" aria-labelledby={title} data-testid="actual-truth">
    <header className="actual-truth-header"><h3 id={title}>The Actual Truth</h3></header>
    <div className={'actual-truth-body' + (showNote ? ' has-rhetoric' : '')}>
      {selected?.rebuttal && selectedClaim && <section className="actual-truth-section">
        <span className={'claim-verdict verdict-' + selectedClaim.verdict} style={{color: factualityColor(selectedClaim.verdict, selectedPoints)}}>{researchedVerdict(selectedClaim.verdict, selected)}</span>
        <p className="passage-assertion">{selectedClaim.claim}</p>
        <ContextualRebuttal report={selected.rebuttal} />
      </section>}
      {showNote && <div className="actual-truth-section actual-truth-rhetoric">
        <h4>{note.label}</h4>
        <p>{note.text}<SourceRefs urls={note.sources.map(source => source.url)} /></p>
        {note.quote && <p className="actual-truth-quote"><q>{note.quote}</q></p>}
      </div>}
      {!!conclusions.length && <div className="actual-truth-section">
        {imageInterpretation && <h4>Image claim · reviewer interpretation</h4>}
        <ul className="actual-truth-facts" aria-label="Sourced findings">{conclusions.map(({index, verdict, report, sources, score}) => <li key={index}>
          <p><strong style={{color: factualityColor(verdict, score)}}>{linked?.index === index
            ? verdict === 'disputed' ? 'Correction to this passage' : 'Evidence on this passage'
            : reportedScope(fact!, index)?.subject ?? claimLabels[verdict]}</strong> {briefFinding(report)}
            <SourceRefs urls={sources.map(source => source.url)} /></p>
        </li>)}</ul>
      </div>}
      {gap && <p className="actual-truth-gap">{pending && <strong>Pending review · </strong>}{gap}</p>}
      <SourceList />
    </div>
  </section>;
}
