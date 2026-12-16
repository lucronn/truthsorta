import { commenterBadges } from './commenterBadges';
import { imageEvidencePassages } from './passageAnnotations';
import { ImageEvidence, Media } from './PostContent';
import { showImageTranscripts } from './readerFeatures';
import { safeUrl } from './text';
import { rankingCategoryNames, type HarmFinding, type Post, type RankingContext, type ReviewEntry } from './types';

export function RankingDetails({ context }: { context: RankingContext }) {
  const {entry, category, tags, tieBreak} = context;
  const isPravda = category === 'untruthful';
  const isComment = category === 'commenters';
  const score = entry.review.harm?.score;
  const pattern = isComment && entry.commenter_pattern;
  const badge = pattern && commenterBadges[pattern.kind];
  const replyTo = entry.parent?.account.acct || entry.parent?.account.username;

  return <section className="review-context rank-reason" aria-labelledby="ranking-reason-title">
    <h3 id="ranking-reason-title">Why it ranked</h3>
    <p className="ranking-position">#{entry.rank} · {rankingCategoryNames[category]}</p>
    {isPravda ? <p><strong>{entry.factuality_points}/60</strong> factuality risk.</p>
      : <p><strong>{score}/100</strong> combined harm{isComment && <> for this account’s highest-scoring reviewed reply{replyTo && <> to @{replyTo}</>}</>}.</p>}
    {tieBreak && <p>{isPravda ? `Equal risk scores are ordered by combined harm (here, ${score}/100).`
      : `Equal harm scores are ordered by factuality risk (here, ${entry.factuality_points}/60).`}
      {tieBreak === 'id' && <> Both scores are tied. Higher {isComment ? 'reply' : 'post'} IDs rank first. This ID is {entry.item.id}.</>}</p>}
    {isComment && <p>{entry.harmful_comments} qualifying {entry.harmful_comments === 1 ? 'reply' : 'replies'} in this account’s reviewed sample.</p>}
    {pattern && badge && <div className="review-commenter-pattern">
      <h4>Reply pattern · <span lang="la">{badge.name}</span> ({badge.translation})</h4>
      <p>{badge.evidence} · {pattern.count}{pattern.kind !== 'recurring_harm' && ` of ${entry.harmful_comments}`}</p>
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
  const hasTranscripts = showImageTranscripts && fact?.screenshot_transcripts?.length;
  if (!media.length && !hasTranscripts && !imageEvidencePassages(fact, item.content_text).length) return null;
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
