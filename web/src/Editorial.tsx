import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, History, Info, LoaderCircle, X } from 'lucide-react';
import wordPolicy from '../../app/editorial_word_policy.json' with { type: 'json' };
import { factualityColor, harmLevelForScore, severityInk, severityLabel } from './severity';
import { reviewHash } from './readerLinks';
import { dismissOnBackdrop, modalTrigger, useModal } from './useModal';
import type { ArchiveCallback, ArchiveStats, ClaimExample, EditorialSnapshot, ExamplePost, Level, PatternCount, Post, RecapWeek, WordUsage } from './types';

export const editorialTags = ['Repeat Claim', 'ALL CAPS Alert', 'Act of God'] as const;
export type EditorialTag = typeof editorialTags[number];

const wordExclusions = new Set([...wordPolicy.excluded_caps, ...wordPolicy.function_words]);
const trumpSignature = new RegExp(wordPolicy.signature, 'gi');

export function postTags(post: Post, callback?: ArchiveCallback): EditorialTag[] {
  const text = post.content_text.normalize('NFKC').replace(/(?:https?:\/\/|www\.)\S+/gi, ' ');
  const capsText = text.replaceAll('’', "'")
    .replace(/(?<![\p{L}\p{N}_])@[\p{L}\p{N}_.-]+/gu, handle => /^@realdonaldtrump\.*$/i.test(handle) ? 'realDonaldTrump' : ' ')
    .replace(trumpSignature, ' ');
  const uppercase = (capsText.match(/\b[A-Z]{3,}\b/g) || []).filter(word => !wordExclusions.has(word));
  const invokesFaith = /\b(?:god bless|thank god|god willing|by the grace of god|pray(?:ing)? (?:for|that)|god (?:saved|protects?)|the lord)\b/i.test(text);
  return editorialTags.filter(tag =>
    tag === 'Repeat Claim' ? (callback?.relation === 'repeated_claim' || callback?.relation === 'opposing_verdicts') : tag === 'ALL CAPS Alert' ? uppercase.length >= 5 : invokesFaith,
  );
}

const dates = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});

function weekEnd(startsOn: string) {
  const end = new Date(startsOn);
  end.setUTCDate(end.getUTCDate() + 6);
  return end;
}

function weekRange(startsOn: string, through?: string | null) {
  return dates.formatRange(new Date(startsOn), through ? new Date(through) : weekEnd(startsOn));
}

const callbackLabels = {
  repeated_claim: 'Earlier review of this claim',
  opposing_verdicts: 'Earlier claim with an opposing verdict',
  opposing_assertions: 'Earlier claim with opposing wording',
  related_claim: 'Earlier claim with similar wording',
};

export function CallbackLink({ callback }: { callback: ArchiveCallback }) {
  return <a className="archive-callback" href={`#post-${callback.post_id}`}>
    <History aria-hidden="true" size={16} /><span><strong>{callbackLabels[callback.relation]}</strong>
      {callback.claim_excerpt && <span className="callback-claim">{callback.claim_excerpt}</span>}<time dateTime={callback.posted_at}>{dates.format(new Date(callback.posted_at))}</time></span><ChevronRight aria-hidden="true" size={15} />
  </a>;
}

type Sample = {title: string; ids: string[]; review?: boolean; claims?: Record<string, ClaimExample>; context?: string};
const Samples = createContext<{posts: Record<string, ExamplePost>; open: (sample: Sample) => void} | null>(null);

function Metric({ ids, className, children, ...sample }: Omit<Sample, 'ids'> & {ids?: string[]; className?: string; children: ReactNode}) {
  const samples = useContext(Samples);
  const available = ids?.filter(id => samples?.posts[id]);
  if (!samples || !available?.length) return <span className={className}>{children}</span>;
  return <button type="button" className={`recap-metric ${className || ''}`} aria-description={`View example posts for ${sample.title}`}
    aria-haspopup="dialog" onClick={modalTrigger(() => samples.open({...sample, ids: available}))}>{children}</button>;
}

function ExampleDialog({ sample, posts, onClose }: {sample: Sample; posts: Record<string, ExamplePost>; onClose: () => void}) {
  const ref = useRef<HTMLDialogElement>(null);
  useModal(ref);
  return <dialog ref={ref} className="recap-examples" aria-labelledby="recap-examples-title" onCancel={onClose} onClick={dismissOnBackdrop(onClose)}>
    <header><h2 id="recap-examples-title">{sample.title} <small>({counted(sample.ids.length, 'example')})</small></h2>
      <button type="button" className="icon-button" aria-label="Close examples" onClick={onClose}><X size={20} aria-hidden="true" /></button></header>
    {sample.context && <p>{sample.context}</p>}
    <ul>{sample.ids.filter(id => posts[id]).map(id => {
      const post = posts[id];
      const claim = sample.claims?.[id];
      const archive = sample.review ? reviewHash(id) + (claim ? `&claim=${claim.claim_index + 1}` : '') : `#post-${id}`;
      return <li key={id}><a href={post.reviewed ? archive : `https://truthsocial.com/@realDonaldTrump/posts/${id}`}
        target={post.reviewed ? undefined : '_blank'} rel={post.reviewed ? undefined : 'noreferrer'}>
        <span>{claim?.claim || post.excerpt || `Post ${id}`}</span>
        <small>{claim?.points != null && <strong style={{color: factualityColor('unverifiable', claim.points)}}>{claim.points}/30 risk · </strong>}
          <time dateTime={post.posted_at}>{dates.format(new Date(post.posted_at))}</time> · {post.reviewed ? sample.review ? 'Archived review' : 'Archived post' : 'Original on Truth Social'}</small>
      </a></li>;
    })}</ul>
  </dialog>;
}

function counted(count: number, unit: string) {
  return `${count.toLocaleString()} ${unit}${count === 1 ? '' : 's'}`;
}

function PatternList({ title, entries, unit }: { title?: string; entries: PatternCount[]; unit: 'post' | 'mention' }) {
  if (!entries.length) return null;
  return <div className="recap-patterns">{title && <h4>{title}</h4>}<ul>{entries.map(({label, count, post_count, example_ids}) =>
    <li key={label}><Metric className="recap-pattern-row" title={`${label} · ${counted(count, unit)}`} ids={example_ids}>
      <strong>{label}</strong><span>{counted(count, unit)}{unit === 'mention' && post_count != null && ` · ${counted(post_count, 'post')}`}</span>
    </Metric></li>)}</ul></div>;
}

function TopTerms({ usage }: { usage: WordUsage }) {
  const maximum = usage.terms[0]?.count || 1;
  const terms = usage.terms.map(({label, count, post_count, example_ids}) => <li key={label}>
    <Metric className="recap-term-row" title={`${label} · ${counted(count, 'mention')}`} ids={example_ids}>
      <strong>{label}</strong><span>{counted(count, 'mention')}{post_count != null && ` · ${counted(post_count, 'post')}`}</span>
      <span className="recap-term-bar" aria-hidden="true"><i style={{width: `${(count / maximum) * 100}%`}} /></span>
    </Metric>
  </li>);
  return <section className="recap-words" aria-labelledby="top-terms-heading">
    <h2 id="top-terms-heading">Political names and terms</h2>
    <p>Eight weeks · <Metric title="Text posts in the eight-week sample" ids={usage.example_ids}>{counted(usage.text_posts, 'archived post')} with text</Metric></p>
    {terms.length ? <ol className="recap-term-list">{terms.slice(0, 3)}</ol> : <p>No recurring terms in this sample.</p>}
    {terms.length > 3 && <details className="recap-more-terms"><summary>{terms.length - 3} more {terms.length === 4 ? 'term' : 'terms'}</summary>
      <ol className="recap-term-list" start={4}>{terms.slice(3)}</ol>
    </details>}
  </section>;
}

const claimVerdicts = [
  ['supported', 'Supported'], ['mixed', 'Mixed'], ['disputed', 'Disputed'],
] as const;
const percent = new Intl.NumberFormat(undefined, {style: 'percent', maximumFractionDigits: 1});

function shareLabel(fraction: number) {
  if (fraction > 0 && fraction < 0.001) return `<${percent.format(0.001)}`;
  if (fraction < 1 && fraction > 0.999) return `>${percent.format(0.999)}`;
  return percent.format(fraction);
}

type DistributionRow = PatternCount & Pick<Sample, 'claims' | 'context'> & {color?: string};

function CountDistribution({ entries, total, label, unit }: {
  entries: DistributionRow[]; total: number; label: string; unit: string;
}) {
  return <ul className="recap-counts" aria-label={label}>
    {entries.map(({label, count, color, example_ids, claims, context}) => {
      const fraction = count / total;
      return <li key={label}><Metric className="recap-count-row" ids={example_ids} claims={claims} context={context} review title={`${label} · ${count.toLocaleString()} of ${counted(total, unit)}`}>
        <span>{label}</span>
        <span className="recap-count-track" aria-hidden="true"><i style={{width: `${fraction * 100}%`, backgroundColor: color}} /></span>
        <strong>{count.toLocaleString()}</strong><span className="recap-share">{shareLabel(fraction)}</span>
      </Metric></li>;
    })}
  </ul>;
}

function claimDistribution(stats: ArchiveStats): DistributionRow[] {
  const sample = stats.samples || {};
  const counts: DistributionRow[] = claimVerdicts.map(([verdict, label]) => ({
    label, count: stats.claim_verdicts[verdict], color: factualityColor(verdict), example_ids: sample[verdict],
    claims: stats.claim_examples?.[verdict],
    context: verdict === 'supported' && stats.claim_examples?.supported
      ? 'We count details that change the substance of a claim. Routine biographies, candidate lists and personal arrangements stay in Review details.' : undefined,
  }));
  const total = stats.claim_verdicts.unverifiable;
  const editorial = stats.editorial_lie_claims ?? 0;
  const context: string[] = [];
  if (stats.posts_with_unsupported_claims != null && stats.scored_unsupported_claims != null) {
    const scored = stats.scored_unsupported_claims === total ? 'all' : `${stats.scored_unsupported_claims.toLocaleString()} of`;
    context.push(`We scored ${scored} ${counted(total, 'unsupported claim')} across ${counted(stats.posts_with_unsupported_claims, 'post')}.`);
  }
  if (editorial) context.push(`The chart lists ${editorial.toLocaleString()} of these separately as “Lie”.`);
  counts.push({
    label: 'Unsupported', count: total - editorial, color: severityInk('low'),
    example_ids: sample.unsupported ?? (editorial ? undefined : sample.unverifiable),
    claims: stats.claim_examples?.unsupported, context: context.join(' '),
  });
  if (editorial) counts.push({
    label: 'Lie', count: editorial, color: severityInk('critical'),
    example_ids: sample.editorial_lie, claims: stats.claim_examples?.editorial_lie,
    context: 'TruthSorta gives this rating to the president’s own factual assertions that remain unsupported after further research.',
  });
  return counts;
}

function ArchiveOverview({ stats }: { stats: ArchiveStats }) {
  const sample = stats.samples || {};
  const verdictCounts = claimDistribution(stats);
  const flagged = stats.posts_with_flagged_claims;
  const claimCount = verdictCounts.reduce((sum, entry) => sum + entry.count, 0);
  const harmCounts = (Object.keys(severityLabel) as Level[]).map(level => ({
    label: severityLabel[level], count: stats.harm_levels[level], color: severityInk(level), example_ids: sample[level],
  }));
  const postRange = stats.oldest_post && stats.newest_post &&
    dates.formatRange(new Date(stats.oldest_post), new Date(stats.newest_post));
  return <section className="recap-archive" aria-labelledby="recap-archive-heading">
    <header className="recap-archive-heading">
      <h2 id="recap-archive-heading">Trump’s post archive</h2>
      {postRange && <span>{postRange}</span>}
    </header>
    {stats.observed_posts === 0 ? <p>No dated posts in the archive yet.</p> :
      <p><Metric ids={sample.reviewed} title="Reviewed posts">{stats.reviewed_posts.toLocaleString()}</Metric> of <Metric ids={sample.observed} title="Dated archive posts">{counted(stats.observed_posts, 'dated post')}</Metric> reviewed.</p>}
    {stats.reviewed_posts > 0 && <div className="recap-archive-panels">
      <section aria-labelledby="archive-harm-heading">
        <h3 id="archive-harm-heading">Harm scores</h3>
        {stats.scored_posts > 0 ? <>
          {stats.median_harm != null && <p className="recap-stat-value"><Metric ids={sample.median} review title="Posts at the median harm score"><strong>{stats.median_harm.toLocaleString()}<small>/100</small></strong></Metric> median</p>}
          <CountDistribution entries={harmCounts} total={stats.scored_posts} label="Scored posts by harm level" unit="scored post" />
          <p className="recap-post-rate"><Metric ids={sample.scored} review title="Posts with harm scores">{counted(stats.scored_posts, 'scored post')}</Metric> of <Metric ids={sample.reviewed} title="Reviewed posts">{stats.reviewed_posts.toLocaleString()} reviewed</Metric></p>
        </> : <p>No evidence-backed scores yet.</p>}
      </section>
      <section aria-labelledby="archive-claims-heading">
        <h3 id="archive-claims-heading">Factual claims</h3>
        {claimCount > 0 ? <>
          <p className="recap-stat-value"><Metric ids={sample.claims} review title="Posts with assessed claims"><strong>{claimCount.toLocaleString()}</strong></Metric> assessed {claimCount === 1 ? 'claim' : 'claims'}</p>
          <CountDistribution entries={verdictCounts} total={claimCount} label="Assessed claims by verdict" unit="individual claim" />
          {stats.posts_with_claims > 0 && (flagged != null ? <p className="recap-post-rate">
            <Metric ids={sample.flagged} review title="Posts with mixed, disputed or unsupported claims"><strong>{flagged.toLocaleString()} of {stats.posts_with_claims.toLocaleString()}</strong> posts with claims ({shareLabel(flagged / stats.posts_with_claims)})</Metric> had at least one mixed, disputed or unsupported claim.
          </p> : <p className="recap-post-rate"><Metric ids={sample.disputed} review title="Posts with at least one disputed claim">{stats.posts_with_disputed_claims.toLocaleString()}</Metric>
            {' of '}<Metric ids={sample.claims} review title="Posts with assessed claims">{counted(stats.posts_with_claims, 'post')} with assessed claims</Metric> had a dispute ({shareLabel(stats.posts_with_disputed_claims / stats.posts_with_claims)}).
          </p>)}
        </> : <p>No claims assessed.</p>}
      </section>
    </div>}
  </section>;
}

function AverageHarm({ score, period, ids }: { score: number; period: string; ids?: string[] }) {
  const level = harmLevelForScore(score);
  return <div className="recap-score">
    <Metric ids={ids} review title={`Average harm · ${period}`}><strong>{score.toLocaleString()}</strong>/100 average harm · {severityLabel[level]}</Metric>
    <div className="recap-meter" aria-hidden="true">
      <i style={{width: `${score}%`, backgroundColor: severityInk(level)}} />
    </div>
  </div>;
}

export function WeeklyRecap({ data, error, onRetry }: { data: EditorialSnapshot | null; error: boolean; onRetry: () => void }) {
  const [sample, setSample] = useState<Sample | null>(null);
  const weeks = data?.weeks ?? [];
  const emptyWeeks = weeks.filter(week => week.observed === 0);
  const through = data?.archive_stats?.newest_post?.slice(0, 10);
  const firstDate = data?.archive_stats?.oldest_post?.slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const beforeCoverage = (week: RecapWeek) => firstDate && weekEnd(week.starts_on).toISOString().slice(0, 10) < firstDate;
  const posts = data?.examples || {};
  const weekRows = weeks.filter(week => week.observed > 0).map((week, index) => {
    const latest = index === 0;
    const end = weekEnd(week.starts_on).toISOString().slice(0, 10);
    const cutoff = latest && through && through >= week.starts_on && through <= end ? through : undefined;
    const currentWeek = cutoff && week.starts_on <= today && today <= end;
    const latestTitle = currentWeek ? 'Week to date' : week === weeks[0] ? 'Latest week' : 'Latest week with posts';
    const period = weekRange(week.starts_on, cutoff);
    const bothPatterns = week.themes.length > 0 && week.uppercase_words.length > 0;
    return <section className={`recap-week${latest ? ' latest-week' : ''}`} key={week.starts_on}>
      <div className="recap-week-label"><h3>{latest ? latestTitle : period}</h3>
        {latest && <span>{cutoff ? <>Data through <time dateTime={cutoff}>{dates.format(new Date(cutoff))}</time> UTC</> : period}</span>}
        {!latest && firstDate && week.starts_on < firstDate && firstDate <= end && <span>Coverage began {dates.format(new Date(firstDate))}</span>}
        <p className="recap-week-volume">
          <Metric ids={week.samples?.observed} title={`Archived posts · ${period}`}>{counted(week.observed, 'archived post')}</Metric> · <Metric ids={week.samples?.reviewed} title={`Reviewed posts · ${period}`}>{week.reviewed.toLocaleString()} reviewed</Metric>
          {week.scored != null && <> · <Metric ids={week.samples?.scored} review title={`Scored posts · ${period}`}>{week.scored.toLocaleString()} scored</Metric></>}
        </p>
      </div>
      {week.average_harm != null && <AverageHarm score={week.average_harm} period={period} ids={week.samples?.scored} />}
      {!!(week.themes.length || week.uppercase_words.length) && <details className="recap-disclosure"><summary>{bothPatterns ? 'Weekly patterns' : week.themes.length ? 'Themes' : 'Uppercase words'}</summary>
        <div className="recap-pattern-grid"><PatternList title={bothPatterns ? 'Themes' : undefined} entries={week.themes} unit="post" /><PatternList title={bothPatterns ? 'Uppercase words' : undefined} entries={week.uppercase_words} unit="mention" /></div>
      </details>}
    </section>;
  });
  return <Samples.Provider value={{posts, open: setSample}}><section className="weekly-recap" aria-label="Weekly recap">
    {!data && (error ?
      <div className="feed-error" role="alert"><Info aria-hidden="true" size={21} /><h2>The recap couldn’t be loaded.</h2><button className="secondary-button" onClick={onRetry}>Try again</button></div> :
      <div className="thread-loading" role="status"><LoaderCircle aria-hidden="true" size={17} className="spin" />Loading the recap…</div>)}
    {data && !data.archive_stats && !weeks.length && <p className="recap-empty">No dated posts in the archive yet.</p>}
    {weeks.length > 0 && <section aria-label="Latest eight weeks">
      {weekRows[0]}
      {weekRows.length > 1 && <details className="recap-previous-weeks">
        <summary>{counted(weekRows.length - 1, 'earlier week')} with posts</summary>{weekRows.slice(1)}
      </details>}
      {emptyWeeks.length > 0 && <details className="recap-empty-weeks">
        <summary>{counted(emptyWeeks.length, 'week')} {emptyWeeks.every(beforeCoverage) ? 'before archive coverage' : 'with no archived posts'}</summary>
        <ul>{emptyWeeks.map(week => <li key={week.starts_on}><time dateTime={week.starts_on}>{weekRange(week.starts_on)}</time>
          {beforeCoverage(week) && !emptyWeeks.every(beforeCoverage) && ' · Before coverage'}</li>)}</ul>
      </details>}
    </section>}
    {data?.word_usage && <TopTerms usage={data.word_usage} />}
    {data?.archive_stats && <ArchiveOverview stats={data.archive_stats} />}
    {sample && <ExampleDialog sample={sample} posts={posts} onClose={() => setSample(null)} />}
  </section></Samples.Provider>;
}
