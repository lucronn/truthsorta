import { cardVerdict, claimTallies, publicExplanation } from './claimResearch';
import { commenterBadges } from './commenterBadges';
import { imageEvidencePassages } from './passageAnnotations';
import { ImageEvidence, Media } from './PostContent';
import { safeUrl } from './text';
import { rankingCategoryNames, type HarmFinding, type Post, type RankingContext, type ReviewEntry } from './types';

export function RankingDetails({ context }: { context: RankingContext }) {
  const {entry, category, tags} = context;
  const fact = entry.review.fact_check;
  const isPravda = category === 'untruthful';
  const isComment = category === 'commenters';
  const score = entry.review.harm?.score;
  const rationale = publicExplanation((isPravda ? fact?.explanation : fact?.content_harm.rationale) || '');
  const claims = fact ? claimTallies(fact).filter(group => ['disputed', 'mixed', 'unverifiable'].includes(group.verdict)) : [];
  const pattern = isComment && entry.commenter_pattern;
  const badge = pattern && commenterBadges[pattern.kind];
  const replyTo = entry.parent?.account.acct || entry.parent?.account.username;

  return <section className="review-context rank-reason" aria-labelledby="ranking-reason-title">
    <h3 id="ranking-reason-title">Why it ranked</h3>
    <p className="ranking-position">#{entry.rank} · {rankingCategoryNames[category]}</p>
    {isPravda ? <>
      <p>{fact && <>{cardVerdict(fact, true).label} · </>}<strong>{entry.factuality_points}/60</strong> factuality risk</p>
      <p>Pravda ranks posts by factuality risk from sourced disputed and mixed claims.</p>
    </> : <p>{isComment ? 'This account ranks by the combined harm of its highest-scoring reviewed reply' : 'Posts rank by combined harm'}{score != null && <> (<strong>{score}/100</strong>)</>}.</p>}
    {rationale && <p>{rationale}</p>}
    {!!claims.length && <p><strong>Claim findings</strong> · {claims.map(group => `${group.indices.length} ${group.label}`).join(' · ')}</p>}
    {isComment && <p>{replyTo && <>Reply to @{replyTo} · </>}{entry.harmful_comments} harmful {entry.harmful_comments === 1 ? 'comment' : 'comments'} in the reviewed sample</p>}
    {pattern && badge && <div className="review-commenter-pattern">
      <h4><span lang="la">{badge.name}</span> · {badge.label}</h4>
      <p>{badge.evidence} · {pattern.count}{pattern.kind !== 'recurring_harm' && ` of ${entry.harmful_comments}`}</p>
      <p>{badge.glossary}</p>
    </div>}
    {!!tags?.length && <ul className="review-editorial-tags" role="list" aria-label="Editorial tags">{tags.map(tag => <li key={tag}>{tag}</li>)}</ul>}
  </section>;
}

const targetCategories = new Set([
  'coded_hate', 'conspiratorial_targeting', 'credible_threat_language', 'dehumanization',
  'direct_violence', 'dog_whistle', 'doxxing', 'exclusionary_rhetoric', 'extreme_hostility', 'harassment',
  'harassment_campaign', 'hate_slur', 'incitement', 'scapegoating',
]);

export function ReviewTargets({ findings }: { findings: Iterable<HarmFinding> }) {
  const names = new Map<string, string>();
  for (const finding of findings) {
    const target = finding.target?.trim();
    if (target && (finding.evidence_from === 'image' || targetCategories.has(finding.category))) {
      names.set(target.toLowerCase(), target);
    }
  }
  const groupedNames = new Set([...names.keys()].flatMap(target =>
    target.includes(',') ? target.split(',').map(name => name.trim()) : []));
  const targets = [...names].filter(([name]) => !groupedNames.has(name));
  if (!targets.length) return null;
  return <section className="review-context" id="review-targets" aria-labelledby="review-targets-title">
    <h3 id="review-targets-title">Targets</h3>
    <ul>{targets.map(([name, target]) => <li key={name}>{target}</li>)}</ul>
  </section>;
}

export function ReviewAttachments({ item, entry }: { item: Post; entry?: ReviewEntry }) {
  const media = item.media_attachments || [];
  const fact = entry?.result?.fact_check;
  if (!media.length && !fact?.screenshot_transcripts?.length && !imageEvidencePassages(fact, item.content_text).length) return null;
  const missing = media.filter(attachment => !safeUrl(attachment.url) && !safeUrl(attachment.preview_url)).length;
  return <section className="review-context review-attachments" aria-labelledby="review-attachments-title">
    <h3 id="review-attachments-title">Attachments</h3>
    {(!media.length || missing > 0) && <p>{missing > 1 ? `${missing} original attachments are unavailable.` : 'An original attachment is unavailable.'}</p>}
    <Media post={item} entry={entry} />
    <ImageEvidence entry={entry} caption={item.content_text} />
  </section>;
}

export function Engagement({ item }: { item: Post }) {
  const metrics = [
    {name: 'Replies', value: item.replies_count},
    {name: 'ReTruths', value: item.reblogs_count},
    {name: 'Likes', value: item.favourites_count},
  ];
  if (!metrics.some(metric => metric.value != null)) return null;
  return <section className="review-context review-engagement" aria-labelledby="review-engagement-title">
    <h3 id="review-engagement-title">Engagement on Truth Social</h3>
    <dl>{metrics.map(({name, value}) => value != null && <div key={name}><dt>{name}</dt><dd>{value.toLocaleString()}</dd></div>)}</dl>
  </section>;
}
