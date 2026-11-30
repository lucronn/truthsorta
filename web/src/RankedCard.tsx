import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { verdicts } from './Assessment';
import { commenterBadges } from './commenterBadges';
import { annotatePassages } from './passageAnnotations';
import { AnnotationKey, Media, ImageEvidence } from './PostContent';
import { CardAuthor, CardHeader, CardOriginal, CardScore, CardShareImage, CardTargets, CardTeaching, identifiedTargets, itemSourceUrl } from './ReviewCard';
import { cleanText } from './text';
import { factualityColor } from './severity';
import { modalTrigger } from './useModal';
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
  const source = itemSourceUrl(item);
  const isComment = category === 'commenters';
  const factualityTab = category === 'untruthful';
  const kind = isComment ? 'comment' : 'post';
  const original = cleanText(item.content_text);
  const imageFinding = fact?.content_harm.images_assessed && fact.content_harm.findings.some(finding => finding.evidence_from === 'image');
  const targetList = identifiedTargets(review);
  const counts = [[row.disputed_claims, 'disputed'], [row.mixed_claims, 'mixed'], [row.unverified_claims, 'not verified']]
    .filter(([number]) => Number(number) > 0).map(([number, label]) => `${number} ${label}`).join(' · ');
  const scoreIsPartial = review.harm_composition?.evidence_status === 'gaps' && harm?.score === 0;
  const pattern = isComment ? row.commenter_pattern : null;
  const badge = pattern && commenterBadges[pattern.kind];
  const openReview = modalTrigger(onOpen);
  const showAttachments = !isComment && item.media_attachments.length > 0;
  const contextLabel = isComment ? 'Full context' : showAttachments ? 'Attachments and context' : 'Why it ranked';
  const actions = <div className="rank-card-footer">
    {fact && <details className={`rank-reason explanation-panel${showAttachments ? ' rank-full-post' : ''}`} onToggle={event => setContextOpen(event.currentTarget.open)}>
      <summary>{contextLabel}</summary>
      {contextOpen && <>
        {isComment && original && <AnnotationKey passages={annotatePassages(original, fact, review.harm_composition?.contributions)
          .filter(passage => passage.signals.length)} />}
        <Media post={item} entry={entry} hideImageEvidence />
        {imageFinding && <ImageEvidence entry={entry} />}
        {targetList.length > 0 && <p>Targets identified · {targetList.join(' · ')}</p>}
      </>}
      <p>{factualityTab ? fact.explanation : fact.content_harm.rationale}</p>
      {isComment && <p>{row.parent && `Reply to @${row.parent.account.acct || row.parent.account.username || 'realDonaldTrump'} · `}{row.harmful_comments} harmful {row.harmful_comments === 1 ? 'comment' : 'comments'} in the reviewed sample</p>}
      {badge && pattern && <p>{badge.evidence} · {pattern.count}{pattern.kind !== 'recurring_harm' && ` of ${row.harmful_comments}`}</p>}
    </details>}
    <button type="button" className="text-button" aria-label="Read the review & sources" aria-haspopup="dialog" onClick={openReview}>Review &amp; sources</button>
    <CardShareImage item={item} review={review} kind={kind} parent={row.parent} rank={row.rank} ranking={category} />
    <a href={source} target="_blank" rel="noreferrer" aria-label={`View original ${kind}`}>View original<ArrowUpRight size={14} aria-hidden="true" /></a>
  </div>;

  return <article className="ranked-card capture-card ranked-comment-card" id={`ranked-item-${item.id}`} aria-label={`Rank ${row.rank}, ${kind} by @${acct}`} data-testid="ranked-card">
    <CardHeader>
      <div className="rank-marker">
        <span className="rank-number" aria-label={`Rank ${row.rank}`}>#{row.rank}</span>
        {badge && <span className="rank-standing">
          <span className="rank-standing-name" lang="la"><span className={`legend-dot ${badge.color}`} aria-hidden="true" />{badge.name}</span>
          <small>{badge.label}</small>
        </span>}
      </div>
    </CardHeader>
    <div className="rank-comment-header"><CardAuthor item={item} inlineDate /><CardScore item={item} review={review} onOpen={onOpen} /></div>
    {!!tags?.length && <div className="editorial-tags ranked-tag-labels" aria-label="Editorial tags">{tags.map(tag => <span key={tag}>{tag}</span>)}</div>}
    {original.trim() ? <CardOriginal item={item} entry={entry} kind={kind} hideColorKey={isComment} />
    : !imageFinding && <p className="rank-attachment-note">{item.media_attachments.length
      ? `Media-only ${kind}. Open “${contextLabel}” to view the attachment.`
      : `No original text or attachment is available for this ${kind}.`}</p>}
    <footer className="rank-comment-review" aria-label="TruthSorta review notes">
      <span className="rank-comment-review-label">Review notes</span>
      {imageFinding && <ImageEvidence entry={entry} compact />}
      {(targetList.length > 0 || counts || scoreIsPartial || !isComment) && <div className="rank-comment-record">
        {factualityTab && <p className="rank-factuality" style={{color: factualityColor(fact?.verdict ?? 'unverifiable', row.factuality_points, 60, 'darkInk')}}>{factualityLabel(row)} · <strong>{row.factuality_points}/60</strong> factuality risk</p>}
        <CardTargets targets={targetList} />
        {(counts || !isComment) && <p className="rank-comment-facts"><strong>Fact check</strong> {counts || (fact ? verdicts[fact.verdict] : 'Unavailable')}</p>}
        {scoreIsPartial && <p className="rank-comment-facts">Factual risk remains unresolved.</p>}
      </div>}
      <CardTeaching review={review} />
      {actions}
    </footer>
  </article>;
}
