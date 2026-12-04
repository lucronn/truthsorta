import { ChevronRight, History, Info, LoaderCircle } from 'lucide-react';
import { harmLevelForScore, severityLabel, severityPalette } from './severity';
import type { ArchiveCallback, EditorialSnapshot, PatternCount, Post, WordUsage } from './types';

export const editorialTags = ['Repeat Claim', 'ALL CAPS Alert', 'Act of God'] as const;
export type EditorialTag = typeof editorialTags[number];

const wordExclusions = new Set(['USA', 'USD', 'FBI', 'ICE', 'GDP', 'NATO']);
export function postTags(post: Post, callback?: ArchiveCallback): EditorialTag[] {
  const text = post.content_text.replace(/https?:\/\/\S+/gi, ' ');
  const uppercase = (text.match(/\b[A-Z]{3,}\b/g) || []).filter(word => !wordExclusions.has(word));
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
  return <div className="recap-patterns"><h3>{title}</h3><ul>{entries.map(({label, count}) => <li key={label}>{label}<span>{count} {count === 1 ? unit : `${unit}s`}</span></li>)}</ul></div>;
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

function AverageHarm({ score }: { score: number }) {
  const level = harmLevelForScore(score);
  return <div className="recap-score">
    <span><strong>{score.toLocaleString()}</strong>/100 average harm · {severityLabel[level]} Harm</span>
    <div className="recap-meter" aria-hidden="true">
      <i style={{width: `${score}%`, backgroundColor: `rgb(${severityPalette[level].rgb})`}} />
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
    {data && !weeks.length && <p className="recap-empty">No dated posts in the archive yet.</p>}
    {weeks.filter(week => week.observed > 0).map(week => <section className="recap-week" key={week.starts_on}>
      <div className="recap-week-label"><h2>{weekRange(week.starts_on)}</h2>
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
    {data?.word_usage && <TopTerms usage={data.word_usage} />}
  </section>;
}
