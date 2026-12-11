import { ChevronRight, History, Info, LoaderCircle } from 'lucide-react';
import wordPolicy from '../../app/editorial_word_policy.json' with { type: 'json' };
import { harmLevelForScore, severityInk, severityLabel } from './severity';
import type { ArchiveCallback, ArchiveStats, EditorialSnapshot, Level, PatternCount, Post, WordUsage } from './types';

export const editorialTags = ['Repeat Claim', 'ALL CAPS Alert', 'Act of God'] as const;
export type EditorialTag = typeof editorialTags[number];

const wordExclusions = new Set(wordPolicy.excluded_caps);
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

function weekRange(startsOn: string) {
  const start = new Date(startsOn);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  return dates.formatRange(start, end);
}

const callbackLabels = {
  repeated_claim: 'Earlier review of this claim',
  opposing_verdicts: 'Earlier claim with an opposing verdict',
  opposing_assertions: 'Earlier claim with opposing wording',
  related_claim: 'Earlier claim with similar wording',
};

export function CallbackLink({ callback }: { callback: ArchiveCallback }) {
  return <a className="archive-callback" href={`#post-${callback.post_id}`}>
    <History aria-hidden="true" size={16} /><span><strong>{callbackLabels[callback.relation]}</strong><time dateTime={callback.posted_at}>{dates.format(new Date(callback.posted_at))}</time></span><ChevronRight aria-hidden="true" size={15} />
  </a>;
}

function PatternList({ title, entries, unit }: { title: string; entries: PatternCount[]; unit: string }) {
  if (!entries.length) return null;
  return <div className="recap-patterns"><h4>{title}</h4><ul>{entries.map(({label, count}) => <li key={label}>{label}<span>{count} {count === 1 ? unit : `${unit}s`}</span></li>)}</ul></div>;
}

function TopTerms({ usage }: { usage: WordUsage }) {
  const maximum = usage.terms[0]?.count || 1;
  return <section className="recap-words" aria-labelledby="top-terms-heading">
    <h2 id="top-terms-heading">Trump’s most-used terms</h2>
    <p>Mentions in {usage.text_posts.toLocaleString()} saved {usage.text_posts === 1 ? 'post' : 'posts'} with text over eight weeks.</p>
    {usage.terms.length ? <ol className="recap-term-list">
      {usage.terms.map(({label, count}) => <li key={label}>
        <span>{label}</span><strong>{count.toLocaleString()}</strong>
        <span className="recap-term-bar" aria-hidden="true"><i style={{width: `${(count / maximum) * 100}%`}} /></span>
      </li>)}
    </ol> : <p>No recurring terms found in this sample.</p>}
  </section>;
}

const claimVerdicts = [
  ['supported', 'Supported'], ['mixed', 'Mixed'], ['disputed', 'Disputed'], ['unverifiable', 'Unverifiable'],
] as const;
const percent = new Intl.NumberFormat(undefined, {style: 'percent', maximumFractionDigits: 1});

function shareLabel(fraction: number) {
  if (fraction > 0 && fraction < 0.001) return `<${percent.format(0.001)}`;
  if (fraction < 1 && fraction > 0.999) return `>${percent.format(0.999)}`;
  return percent.format(fraction);
}

function CountDistribution({ entries, total, label }: {
  entries: (PatternCount & {color?: string})[]; total: number; label: string;
}) {
  return <ul className="recap-counts" aria-label={label}>
    {entries.map(({label, count, color}) => {
      const fraction = count / total;
      return <li key={label}>
        <span>{label}</span>
        <span className="recap-count-track" aria-hidden="true"><i style={{width: `${fraction * 100}%`, backgroundColor: color}} /></span>
        <strong>{count.toLocaleString()}</strong><span className="recap-share">{shareLabel(fraction)}</span>
      </li>;
    })}
  </ul>;
}

function ArchiveOverview({ stats }: { stats: ArchiveStats }) {
  const verdictCounts = claimVerdicts.map(([verdict, label]) => ({label, count: stats.claim_verdicts[verdict]}));
  const claimCount = verdictCounts.reduce((sum, entry) => sum + entry.count, 0);
  const harmCounts = (Object.keys(severityLabel) as Level[]).map(level => ({
    label: severityLabel[level], count: stats.harm_levels[level], color: severityInk(level),
  }));
  const postRange = stats.oldest_post && stats.newest_post &&
    dates.formatRange(new Date(stats.oldest_post), new Date(stats.newest_post));
  return <section className="recap-archive" aria-labelledby="recap-archive-heading">
    <header className="recap-archive-heading">
      <h2 id="recap-archive-heading">Trump’s post archive</h2>
      {postRange && <span>{postRange}</span>}
    </header>
    {stats.observed_posts === 0 ? <p>No dated posts in the archive yet.</p> :
      <p><strong>{stats.reviewed_posts.toLocaleString()} of {stats.observed_posts.toLocaleString()}</strong> dated {stats.observed_posts === 1 ? 'post' : 'posts'} reviewed.</p>}
    {stats.reviewed_posts > 0 && <div className="recap-archive-panels">
      <section aria-labelledby="archive-harm-heading">
        <h3 id="archive-harm-heading">Harm scores</h3>
        {stats.scored_posts > 0 ? <>
          {stats.median_harm != null && <p className="recap-stat-value"><strong>{stats.median_harm.toLocaleString()}<small>/100</small></strong> median score</p>}
          <p>{stats.scored_posts.toLocaleString()} of {stats.reviewed_posts.toLocaleString()} reviewed {stats.reviewed_posts === 1 ? 'post' : 'posts'} had evidence for a score.</p>
          <CountDistribution entries={harmCounts} total={stats.scored_posts} label="Scored posts by harm level" />
        </> : <p>No reviewed posts have an evidence-backed harm score.</p>}
      </section>
      <section aria-labelledby="archive-claims-heading">
        <h3 id="archive-claims-heading">Factual claims</h3>
        {claimCount > 0 ? <>
          <p className="recap-stat-value"><strong>{claimCount.toLocaleString()}</strong> {claimCount === 1 ? 'claim' : 'claims'} assessed</p>
          <p>{stats.posts_with_disputed_claims.toLocaleString()} of {stats.posts_with_claims.toLocaleString()} {stats.posts_with_claims === 1 ? 'post' : 'posts'} with assessed claims had at least one disputed claim.</p>
          <CountDistribution entries={verdictCounts} total={claimCount} label="Assessed claims by verdict" />
        </> : <p>No factual claims were assessed in these reviews.</p>}
      </section>
    </div>}
  </section>;
}

function AverageHarm({ score }: { score: number }) {
  const level = harmLevelForScore(score);
  return <div className="recap-score">
    <span><strong>{score.toLocaleString()}</strong>/100 average harm · {severityLabel[level]} Harm</span>
    <div className="recap-meter" aria-hidden="true">
      <i style={{width: `${score}%`, backgroundColor: severityInk(level)}} />
    </div>
  </div>;
}

export function WeeklyRecap({ data, error, onRetry }: { data: EditorialSnapshot | null; error: boolean; onRetry: () => void }) {
  const weeks = data?.weeks ?? [];
  const emptyWeeks = weeks.filter(week => week.observed === 0);
  return <section className="weekly-recap" aria-label="Weekly recap">
    {!data && (error ?
      <div className="feed-error" role="alert"><Info aria-hidden="true" size={21} /><h2>The recap couldn’t be loaded.</h2><button className="secondary-button" onClick={onRetry}>Try again</button></div> :
      <div className="thread-loading" role="status"><LoaderCircle aria-hidden="true" size={17} className="spin" />Loading the recap…</div>)}
    {data?.archive_stats && <ArchiveOverview stats={data.archive_stats} />}
    {data && !data.archive_stats && !weeks.length && <p className="recap-empty">No dated posts in the archive yet.</p>}
    {weeks.length > 0 && <section aria-labelledby="recap-weeks-heading">
      <h2 id="recap-weeks-heading" className="recap-weeks-heading">Latest eight weeks</h2>
      {weeks.filter(week => week.observed > 0).map(week => <section className="recap-week" key={week.starts_on}>
        <div className="recap-week-label"><h3>{weekRange(week.starts_on)}</h3>
          <span>{week.reviewed} of {week.observed} reviewed{week.scored != null && week.scored !== week.reviewed && ` · ${week.scored} scored`}</span>
        </div>
        {week.average_harm != null && <AverageHarm score={week.average_harm} />}
        {!!(week.themes.length || week.uppercase_words.length) && <details className="recap-disclosure"><summary>Themes &amp; uppercase words</summary>
          <div className="recap-pattern-grid"><PatternList title="Themes" entries={week.themes} unit="post" /><PatternList title="Uppercase words" entries={week.uppercase_words} unit="mention" /></div>
        </details>}
      </section>)}
      {emptyWeeks.length > 0 && <details className="recap-empty-weeks">
        <summary>{emptyWeeks.length} {emptyWeeks.length === 1 ? 'week' : 'weeks'} with no archived posts</summary>
        <ul>{emptyWeeks.map(week => <li key={week.starts_on}><time dateTime={week.starts_on}>{weekRange(week.starts_on)}</time></li>)}</ul>
      </details>}
    </section>}
    {data?.word_usage && <TopTerms usage={data.word_usage} />}
  </section>;
}
