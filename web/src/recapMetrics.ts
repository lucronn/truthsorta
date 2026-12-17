import type { ArchiveStats, RecapWeek } from './types';

export const measures = [
  {key: 'average', label: 'Average harm'},
  {key: 'high', label: 'High or critical harm'},
  {key: 'disputed', label: 'Posts with disputed claims'},
  {key: 'unsupported', label: 'Posts with unsupported claims'},
  {key: 'reviewed', label: 'Reviewed'},
] as const;
export type Measure = typeof measures[number]['key'];

const percent = new Intl.NumberFormat(undefined, {style: 'percent', maximumFractionDigits: 1});

export function shareLabel(fraction: number) {
  if (fraction > 0 && fraction < 0.001) return `<${percent.format(0.001)}`;
  if (fraction < 1 && fraction > 0.999) return `>${percent.format(0.999)}`;
  return percent.format(fraction);
}

function rate(count: number | undefined, total: number) {
  return total && count != null ? count / total * 100 : null;
}

// Each rate counts posts once. Individual verdict counts belong to the distribution.
export function measureValue(stats: ArchiveStats, metric: Measure) {
  switch (metric) {
    case 'average': return stats.average_harm ?? null;
    case 'high': return rate(stats.high_harm_posts, stats.scored_posts);
    case 'disputed': return rate(stats.posts_with_disputed_claims, stats.posts_with_claims);
    case 'unsupported': return rate(stats.posts_with_unsupported_claims, stats.posts_with_claims);
    case 'reviewed': return rate(stats.reviewed_posts, stats.observed_posts);
  }
}

export function measureLabel(metric: Measure, value: number | null) {
  if (value == null) return '—';
  return metric === 'average' ? value.toLocaleString() : shareLabel(value / 100);
}

export function missingMeasure(week: RecapWeek, metric: Measure) {
  if (!week.observed) return 'No archived posts';
  if ((metric === 'average' || metric === 'high') && week.stats?.scored_posts === 0) return 'No scored posts';
  if ((metric === 'disputed' || metric === 'unsupported') && week.stats?.posts_with_claims === 0) return 'No assessed claims';
  return 'No data';
}

export function weekEnd(startsOn: string) {
  const end = new Date(startsOn);
  end.setUTCDate(end.getUTCDate() + 6);
  return end;
}

export function weekBounds(week: RecapWeek, archive: ArchiveStats) {
  const monday = week.starts_on;
  const sunday = weekEnd(monday).toISOString().slice(0, 10);
  const first = archive.oldest_post?.slice(0, 10);
  const last = archive.newest_post?.slice(0, 10);
  const start = first && first > monday && first <= sunday ? first : monday;
  const end = last && last >= monday && last < sunday ? last : sunday;
  return {start, end, full: monday === start && sunday === end && sunday < new Date().toISOString().slice(0, 10)};
}

export function weekChange(weeks: RecapWeek[], index: number, archive: ArchiveStats, metric: Measure) {
  const current = weeks[index];
  const previous = weeks[index + 1];
  if (!current?.stats || !previous?.stats || !weekBounds(current, archive).full || !weekBounds(previous, archive).full) return;
  const next = new Date(previous.starts_on);
  next.setUTCDate(next.getUTCDate() + 7);
  if (next.toISOString().slice(0, 10) !== current.starts_on) return;
  const now = measureValue(current.stats, metric);
  const then = measureValue(previous.stats, metric);
  if (now == null || then == null) return;
  const change = now - then;
  if (!change) return 'Unchanged from prior week';
  const magnitude = Math.abs(change);
  const unit = metric === 'average' ? 'point' : 'percentage point';
  const rounded = Math.round(magnitude * 10) / 10;
  if (!rounded) return `Under 0.1 ${unit}s ${change > 0 ? 'higher' : 'lower'} than prior week`;
  return `${change > 0 ? '+' : '−'}${rounded.toLocaleString()} ${unit}${rounded === 1 ? '' : 's'} vs. prior week`;
}
