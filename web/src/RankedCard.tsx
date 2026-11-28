import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { levels, verdicts } from './Assessment';
import { safeUrl } from './api';
import { verdictLabels } from './ChristianAlignment';
import { Media, Avatar, TextContent, Verified } from './PostContent';
import type { ChristianObservation, FactReview, RankingEntry, ReviewEntry } from './types';
import type { EditorialTag } from './Editorial';
import './ranked-card.css';

export const stamp = (date: string) => new Date(date).toLocaleDateString(undefined, {
  month: 'short', day: 'numeric', year: 'numeric',
});

const sentenceSegments = new Intl.Segmenter('en', {granularity: 'sentence'});
const excerptLimit = 215;
const targetCategories = new Set([
  'coded_hate', 'conspiratorial_targeting', 'credible_threat_language', 'dehumanization',
  'direct_violence', 'dog_whistle', 'exclusionary_rhetoric', 'extreme_hostility', 'harassment',
  'harassment_campaign', 'hate_slur', 'incitement', 'scapegoating',
]);
const shortTeachings: Record<string, string> = {
  'Matthew 25:35–40': 'Jesus counts welcoming strangers as service to him.',
  'James 3:9–10': 'James rebukes cursing people who bear God’s likeness.',
  'Ephesians 4:25': 'Paul calls for truthfulness toward one’s neighbor.',
};

function shorten(text: string, limit: number) {
  if (text.length <= limit) return text;
  const prefix = text.slice(0, limit);
  const boundary = prefix.lastIndexOf(' ');
  return `${prefix.slice(0, boundary > limit / 2 ? boundary : prefix.length).trimEnd()}…`;
}

function excerptFor(row: RankingEntry) {
  const text = row.item.content_text.trim();
  if (text.length <= excerptLimit) return {text, shortened: false};
  const fact = row.review.fact_check;
  const findings = fact?.content_harm.findings.filter(f => f.status === 'identified' && f.evidence_from === 'text' && f.excerpt.trim() && f.claim_indices.some(i => fact.claims[i]?.verdict === 'disputed')) || [];
  const segments = [...sentenceSegments.segment(text)];
  // Favor a whole original sentence that contains a cited, disputed claim.
  // Keep the opening when there is no reliable exact match.
  const matched = segments.find(({segment}) => segment.trim().length <= excerptLimit &&
    findings.some(finding => segment.includes(finding.excerpt)));
  if (matched) return {text: matched.segment.trim(), shortened: true};
  const complete = segments.filter((segment, i) => i === 0 || segment.index + segment.segment.trimEnd().length <= excerptLimit);
  if (complete[0]?.segment.trim().length <= excerptLimit && complete.length) {
    return {text: text.slice(0, complete.at(-1)!.index + complete.at(-1)!.segment.length).trim(), shortened: true};
  }
  return {text: shorten(text, excerptLimit), shortened: true};
}

function groupByPassage(signals: ChristianObservation[]) {
  const groups = new Map<string, ChristianObservation[]>();
  for (const signal of signals) {
    const key = signal.scripture.reference;
    const group = groups.get(key);
    if (group) group.push(signal);
    else groups.set(key, [signal]);
  }
  const ordered = [...groups.values()].sort((a, b) =>
    Number(b.some(s => s.direction === 'clashes')) - Number(a.some(s => s.direction === 'clashes')),
  );
  const visible = ordered.slice(0, 3);
  if (!visible.some(group => group.some(s => s.direction === 'supports'))) {
    const positive = ordered.slice(3).find(group => group.some(s => s.direction === 'supports'));
    if (positive) visible[2] = positive;
  }
  return {visible, remaining: ordered.length - visible.length};
}

function applicationFor(group: ChristianObservation[], fact?: FactReview | null) {
  const first = group[0];
  const findings = fact?.content_harm.findings.filter(finding => finding.status === 'identified' && finding.target) || [];
  if (group.every(signal => signal.source === 'reviewed_claim')) {
    if (group.length === 1) return `Disputed assertion. ${first.excerpt}`;
    const claimIndices = fact?.claims.map((claim, index) =>
      group.some(signal => signal.excerpt === claim.claim) ? index : -1).filter(index => index !== -1) || [];
    const shared = claimIndices.length === group.length && findings.find(finding =>
      targetCategories.has(finding.category) && claimIndices.every(index => finding.claim_indices.includes(index)),
    );
    return shared ? `${group.length} disputed claims about ${shared.target}.` : `${group.length} disputed assertions in the saved review.`;
  }
  if (group.some(signal => signal.direction !== first.direction)) {
    return `${first.behavior} and ${group.find(signal => signal.direction !== first.direction)!.behavior.toLowerCase()}.`;
  }
  const target = findings.find(finding => finding.excerpt === first.excerpt)?.target;
  if (target && first.behavior === 'Exclusionary rhetoric') return `Call to expel ${target}.`;
  if (target && first.behavior === 'Degrading people or groups') return `Contempt directed at ${target}.`;
  const firstSentence = sentenceSegments.segment(first.application)[Symbol.iterator]().next().value?.segment.trim();
  return firstSentence || first.behavior;
}

function RankedTeaching({ assessment, fact }: {
  assessment: RankingEntry['review']['christlike']; fact?: FactReview | null;
}) {
  const verdict = assessment?.verdict;
  const {visible, remaining} = groupByPassage(assessment?.signals || []);
  return <section className="rank-teaching" aria-label="Christian teaching" data-testid="ranked-teaching">
    <div className="rank-teaching-heading">
      <h4>Christian teaching</h4>
      <span className={`rank-teaching-status christian-${verdict || 'pending'}`}>{verdict ? verdictLabels[verdict] : 'Unavailable'}</span>
    </div>
    {visible.length > 0 && <dl className="rank-scripture-list">
      {visible.map(group => {
        const {scripture} = group[0];
        const url = safeUrl(scripture.url);
        const directions = new Set(group.map(signal => signal.direction));
        const directionLabel = directions.size > 1 ? 'Mixed' : directions.has('supports') ? 'Aligns' : 'In tension';
        return <div className="rank-scripture-row" key={scripture.reference}>
          <dt>{url ? <a href={url} target="_blank" rel="noreferrer">{scripture.reference}</a> : scripture.reference}</dt>
          <dd>
            <span className="rank-teaching-text">{shortTeachings[scripture.reference] || shorten(scripture.teaching, 120)}</span>
            <span className="rank-application"><strong>{verdict === 'mixed' ? directionLabel : 'Application'}</strong> {shorten(applicationFor(group, fact), 100)}</span>
          </dd>
        </div>;
      })}
    </dl>}
    {remaining > 0 && <p className="rank-more-scripture">+{remaining} {remaining === 1 ? 'passage' : 'passages'} in the full review</p>}
  </section>;
}

function factualityLabel(row: RankingEntry): string {
  const hasSupport = row.review.fact_check?.claims.some(claim => claim.verdict === 'supported');
  if ((row.mixed_claims > 0 && !row.disputed_claims) || (hasSupport && (row.disputed_claims || row.mixed_claims))) {
    return 'Sorta true';
  }
  if (row.disputed_claims > 0) return 'Doesn’t check out';
  return row.unverified_claims ? 'Receipts pending' : 'On the record';
}

export function RankedCard({ row, factualityTab, tags, onOpen }: {
  row: RankingEntry; factualityTab: boolean; tags?: EditorialTag[]; onOpen: () => void;
}) {
  const {item, review} = row;
  const {fact_check: fact, harm} = review;
  const entry: ReviewEntry = {status: 'done', result: review};
  const acct = item.account.acct || item.account.username || 'unknown';
  const source = safeUrl(item.url) || `https://truthsocial.com/@${encodeURIComponent(acct)}/posts/${item.id}`;
  const kind = row.parent ? 'comment' : 'post';
  const excerpt = excerptFor(row);
  const imageFinding = !excerpt.text && fact?.content_harm.images_assessed
    ? fact.content_harm.findings.find(finding => finding.status === 'identified' && finding.evidence_from === 'image')
    : undefined;
  const targets = new Map<string, string>();
  for (const finding of fact?.content_harm.findings || []) {
    const target = finding.target?.trim();
    if (target && finding.status === 'identified' && targetCategories.has(finding.category)) {
      targets.set(target.toLowerCase(), target);
    }
  }
  const targetList = [...targets.values()];
  const counts = [[row.disputed_claims, 'disputed'], [row.mixed_claims, 'mixed'], [row.unverified_claims, 'not verified']]
    .filter(([number]) => Number(number) > 0).map(([number, label]) => `${number} ${label}`).join(' · ');
  const scoreIsPartial = review.harm_composition?.evidence_status === 'gaps' && harm?.score === 0;
  const scoreCaption = scoreIsPartial ? 'Content only' : harm ? levels[harm.level] : 'Score unavailable';

  return <article className="ranked-card capture-card" id={`ranked-item-${item.id}`} data-testid="ranked-card">
    <header className="rank-capture-header">
      <span className="rank-capture-brand"><img src="/brand/truthsorta-mark.svg" alt="" />TruthSorta</span>
      <span className="rank-number" aria-label={`Rank ${row.rank}`}>#{row.rank}</span>
    </header>
    <div className="ranked-author">
      <Avatar account={item.account} />
      <div>
        <div><strong>{item.account.display_name || acct}</strong>{item.account.verified && <Verified />}</div>
        <a href={`https://truthsocial.com/@${encodeURIComponent(acct)}`} target="_blank" rel="noreferrer">@{acct}</a>
      </div>
      {item.created_at && <time dateTime={item.created_at}>{stamp(item.created_at)}</time>}
    </div>
    {!!tags?.length && <div className="editorial-tags ranked-tag-labels" aria-label="Editorial tags">{tags.map(tag => <span key={tag}>{tag}</span>)}</div>}
    {excerpt.text ? <blockquote className="rank-excerpt">
      <span className="rank-label">{row.parent ? 'Comment' : 'Post'}{excerpt.shortened ? ' excerpt' : ' text'}</span>
      <TextContent text={excerpt.text} entry={entry} author={acct} hideColorKey={excerpt.shortened} />
    </blockquote> : imageFinding ? <p className="rank-attachment-note">
      <span className="rank-label">Image evidence · reviewer description</span>
      {shorten(imageFinding.excerpt, excerptLimit)}
    </p> : <p className="rank-attachment-note">Image or media {kind}. The original attachment is below.</p>}
    {targetList.length > 0 && <p className="rank-targets"><strong>Targets identified</strong>{' '}
      {targetList.slice(0, 3).map(target => shorten(target, 66)).join(' · ')}
      {targetList.length > 3 && ` · +${targetList.length - 3} more in the full review`}
    </p>}
    <div className="rank-summary">
      <button type="button" className={`rank-score rank-level-${harm?.level || 'pending'}`} data-testid="harm-meter" onClick={onOpen}
        aria-label={harm ? `${scoreCaption}, ${harm.score} out of 100. Open review.` : 'Open review'}>
        <span className="rank-score-value">{harm ? <><strong>{harm.score}</strong><small>/100</small></> : '—'}</span>
        <span>{scoreCaption}</span>
      </button>
      <div className="rank-summary-facts">
        {factualityTab && <span className="rank-factuality">{factualityLabel(row)} · {row.factuality_points}/60 factuality risk</span>}
        <strong>{counts || (fact ? verdicts[fact.verdict] : 'Fact check unavailable')}</strong>
        {scoreIsPartial && <p>Factual risk remains unresolved.</p>}
      </div>
    </div>
    <RankedTeaching assessment={review.christlike} fact={fact} />
    {fact && <details className="rank-reason explanation-panel">
      <summary>{excerpt.shortened || !!item.media_attachments.length ? `Full ${kind} and ranking context` : 'Why it made the list'}</summary>
      {excerpt.shortened && <TextContent text={item.content_text} entry={entry} author={acct} />}
      <Media post={item} />
      <p>{factualityTab ? fact.explanation : fact.content_harm.rationale}</p>
      {row.parent && <p>Reply to @{row.parent.account.acct || row.parent.account.username || 'realDonaldTrump'} · {row.harmful_comments} harmful {row.harmful_comments === 1 ? 'comment' : 'comments'} in the reviewed sample</p>}
    </details>}
    <footer className="rank-card-footer">
      <button className="text-button" onClick={onOpen}>Read the review &amp; sources<ChevronRight size={15} /></button>
      <a href={source} target="_blank" rel="noreferrer">Original {kind}<ArrowUpRight size={14} /></a>
    </footer>
  </article>;
}
