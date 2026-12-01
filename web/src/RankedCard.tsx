import { useState } from 'react';
import { verdicts } from './Assessment';
import { commenterBadges } from './commenterBadges';
import { annotatePassages, imageEvidencePassages } from './passageAnnotations';
import { AnnotationKey, Media, ImageEvidence } from './PostContent';
import { CardActions, CardAuthor, CardOriginal, CardReading, CardScore, CardTargets, CardTeaching, identifiedTargets } from './ReviewCard';
import { cleanText } from './text';
import { factualityColor } from './severity';
import type { RankingEntry, Rankings, ReviewEntry } from './types';
import type { EditorialTag } from './Editorial';

export { stamp } from './ReviewCard';

function factualityLabel(row: RankingEntry): string {
  const hasSupport = row.review.fact_check?.claims.some(claim => claim.verdict === 'supported');
  if ((row.mixed_claims > 0 && !row.disputed_claims) || (hasSupport && (row.disputed_claims || row.mixed_claims))) {
    return 'Sorta true';
  }
  if (row.disputed_claims > 0) return 'Doesn’t check out';
  return row.unverified_claims ? 'Evidence inconclusive' : 'On the record';
}

export function RankedCard({ row, category, tags, onOpen }: {
  row: RankingEntry; category: keyof Rankings['methodology']; tags?: EditorialTag[]; onOpen: () => void;
}) {
  const [contextOpen, setContextOpen] = useState(false);
  const {item, review} = row;
  const {fact_check: fact, harm} = review;
  const entry: ReviewEntry = {status: 'done', result: review};
  const acct = item.account.acct || item.account.username || 'unknown';
  const isComment = category === 'commenters';
  const factualityTab = category === 'untruthful';
  const kind = isComment ? 'comment' : 'post';
  const original = cleanText(item.content_text);
  const imageFinding = imageEvidencePassages(fact, item.content_text).length > 0;
  const targetList = identifiedTargets(item, review);
  const counts = [[row.disputed_claims, 'disputed'], [row.mixed_claims, 'mixed'], [row.unverified_claims, 'not verified']]
    .filter(([number]) => Number(number) > 0).map(([number, label]) => `${number} ${label}`).join(' · ');
  const scoreIsPartial = review.harm_composition?.evidence_status === 'gaps' && harm?.score === 0;
  const pattern = isComment ? row.commenter_pattern : null;
  const badge = pattern && commenterBadges[pattern.kind];
  const showAttachments = !isComment && item.media_attachments.length > 0;
  const contextLabel = isComment ? 'Full context' : showAttachments ? 'Attachments and context' : 'Why it ranked';
  const context = fact && <details className="rank-reason explanation-panel" onToggle={event => setContextOpen(event.currentTarget.open)}>
      <summary>{contextLabel}</summary>
      {contextOpen && <>
        {isComment && original && <AnnotationKey passages={annotatePassages(original, fact, review.harm_composition?.contributions)
          .filter(passage => passage.signals.length)} />}
        <Media post={item} entry={entry} hideImageEvidence />
        {imageFinding && <ImageEvidence entry={entry} caption={item.content_text} />}
        {targetList.length > 2 && <p>All targets · {targetList.join(' · ')}</p>}
      </>}
      <p>{factualityTab ? fact.explanation : fact.content_harm.rationale}</p>
      {isComment && <p>{row.parent && `Reply to @${row.parent.account.acct || row.parent.account.username || 'realDonaldTrump'} · `}{row.harmful_comments} harmful {row.harmful_comments === 1 ? 'comment' : 'comments'} in the reviewed sample</p>}
      {badge && pattern && <p>{badge.evidence} · {pattern.count}{pattern.kind !== 'recurring_harm' && ` of ${row.harmful_comments}`}</p>}
    </details>;

  return <article className="ranked-card capture-card ranked-comment-card" id={`ranked-item-${item.id}`} aria-label={`Rank ${row.rank}, ${kind} by @${acct}`} data-testid="ranked-card">
    <header className="rank-comment-header"><CardAuthor item={item} rank={row.rank} headingLevel={2} permalink={isComment ? undefined : `#post-${item.id}`} /><CardScore item={item} review={review} onOpen={onOpen} /></header>
    {badge && <div className="rank-standing">
      <span className="rank-standing-name" lang="la"><span className={`legend-dot ${badge.color}`} aria-hidden="true" />{badge.name}</span>
      <small>{badge.label}</small>
    </div>}
    {!!tags?.length && <div className="editorial-tags ranked-tag-labels" aria-label="Editorial tags">{tags.map(tag => <span key={tag}>{tag}</span>)}</div>}
    {original.trim() ? <CardOriginal item={item} entry={entry} kind={kind} hideColorKey={isComment} />
    : !imageFinding && <p className="rank-attachment-note">{item.media_attachments.length
      ? `Media-only ${kind}. See ${contextLabel.toLowerCase()}.`
      : 'Original unavailable.'}</p>}
    <footer className="rank-comment-review" aria-label="TruthSorta review notes">
      {imageFinding && <ImageEvidence entry={entry} caption={item.content_text} compact />}
      {(targetList.length > 0 || counts || scoreIsPartial || !isComment) && <div className="rank-comment-record">
        {factualityTab && <p className="rank-factuality" style={{color: factualityColor(fact?.verdict ?? 'unverifiable', row.factuality_points, 60, 'darkInk')}}>{factualityLabel(row)} · <strong>{row.factuality_points}/60</strong> factuality risk</p>}
        <CardTargets targets={targetList} />
        {(counts || !isComment) && <p className="rank-comment-facts"><strong>Fact check</strong> {counts || (fact ? verdicts[fact.verdict] : 'Unavailable')}</p>}
        {scoreIsPartial && <p className="rank-comment-facts">Factual risk remains unresolved.</p>}
      </div>}
      <CardReading item={item} review={review} preferClaims={factualityTab} />
      <CardTeaching review={review} />
      <CardActions item={item} review={review} kind={kind} parent={row.parent} rank={row.rank} ranking={category} onOpen={onOpen}>{context}</CardActions>
    </footer>
  </article>;
}
