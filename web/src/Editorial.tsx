import { ArrowUpRight, History, Info, LoaderCircle } from 'lucide-react';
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

const dateLabel = (date: string) => new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
}).format(new Date(date));

const callbackLabels = {
  repeated_claim: 'The same reviewed claim',
  opposing_verdicts: 'Opposite cited verdicts',
  opposing_assertions: 'Opposite wording in saved claims',
  related_claim: 'Similar wording in a saved claim',
};

export function CallbackLink({ callback }: { callback: ArchiveCallback }) {
  return <a className="archive-callback" href={`#post-${callback.post_id}`}>
    <History size={16} /><span><strong>Previously on TruthSorta</strong><small>{callbackLabels[callback.relation]} · {dateLabel(callback.posted_at)}</small></span><ArrowUpRight size={15} />
  </a>;
}

function PatternList({ title, entries, unit }: { title: string; entries: PatternCount[]; unit: string }) {
  if (!entries.length) return null;
  return <div className="recap-patterns"><h4>{title}</h4><ul>{entries.map(({label, count}) => <li key={label}>{label}<span>{count} {unit}</span></li>)}</ul></div>;
}

function TopTerms({ usage }: { usage: WordUsage }) {
  const maximum = usage.terms[0]?.count || 1;
  return <section className="recap-words" aria-labelledby="top-terms-heading">
    <h2 id="top-terms-heading">Trump’s most-used terms</h2>
    <p>Mentions in {usage.text_posts.toLocaleString()} saved {usage.text_posts === 1 ? 'post' : 'posts'} with text · Past eight weeks.</p>
    {usage.terms.length ? <ol className="recap-term-list">
      {usage.terms.map(({label, count}) => <li key={label}>
        <span>{label}</span><strong>{count.toLocaleString()}</strong>
        <span className="recap-term-bar" aria-hidden="true"><i style={{width: `${(count / maximum) * 100}%`}} /></span>
      </li>)}
    </ol> : <p>No recurring terms found in this sample.</p>}
  </section>;
}

export function WeeklyRecap({ data, error, onRetry }: { data: EditorialSnapshot | null; error: boolean; onRetry: () => void }) {
  return <section className="weekly-recap" aria-label="Weekly recap">
    {!data && (error ?
      <div className="feed-error" role="alert"><Info size={21} /><h3>The recap couldn’t be loaded.</h3><button className="secondary-button" onClick={onRetry}>Try again</button></div> :
      <div className="thread-loading" role="status"><LoaderCircle size={17} className="spin" />Loading the weekly recap…</div>)}
    {data && !data.weeks.length && <p className="recap-empty">There are no dated posts in the saved archive yet.</p>}
    {data?.word_usage && <TopTerms usage={data.word_usage} />}
    {data?.weeks.map(week => <section className="recap-week" key={week.starts_on}>
      <div className="recap-week-label"><h2>Week of {dateLabel(week.starts_on)}</h2><span>{week.reviewed} of {week.observed} reviewed</span></div>
      {week.average_harm != null && <div className="recap-score">
        <span><strong>{week.average_harm.toLocaleString()}</strong> / 100 average harm</span>
        <div className="recap-meter" aria-hidden="true"><i style={{width: `${week.average_harm}%`}} /></div>
      </div>}
      {!!(week.themes.length || week.uppercase_words.length) && <details className="recap-disclosure"><summary>Recurring themes and uppercase words</summary>
        <div className="recap-pattern-grid"><PatternList title="Themes" entries={week.themes} unit="posts" /><PatternList title="ALL CAPS" entries={week.uppercase_words} unit="mentions" /></div>
      </details>}
    </section>)}
  </section>;
}
