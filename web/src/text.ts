import policy from '../../app/text_policy.json' with { type: 'json' };

const invisible = new RegExp(policy.invisible, 'gu');
const replacements = new RegExp(policy.replacements, 'gu');
const letterOrNumber = /[\p{L}\p{N}]/u;
const escapeRegex = (value: string) => value.replace(/[.*+?^$(){}|\[\]\\]/g, '\\$&');
const quotes = new Map([policy.apostrophes, policy.quotation_marks].flatMap(chars =>
  [...chars].map(char => [char, '[' + escapeRegex(chars) + ']'] as const),
));

const postDateFormat = new Intl.DateTimeFormat(undefined, {month: 'short', day: 'numeric', year: 'numeric'});

export function postDate(value?: string | null): string {
  const date = Date.parse(value ?? '');
  return Number.isFinite(date) ? postDateFormat.format(date) : '';
}

export function cleanText(value: string): string {
  const text = value.replace(invisible, '');
  return text.replace(replacements, (match, index) =>
    /[\p{L}\p{N}]$/u.test(text.slice(0, index)) && /^[\p{L}\p{N}]/u.test(text.slice(index + match.length)) ? ' ' : '',
  );
}

export function safeUrl(value?: string | null): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

/** Identify individual public status permalinks that preserve a speaker's wording. */
export function isOriginalStatement(rawURL: string) {
  const href = safeUrl(rawURL);
  if (!href) return false;
  const url = new URL(href);
  const host = url.hostname.replace(/^www\./, '').replace(/\.$/, '');
  if (url.port) return false;
  return host === 'trumpstruth.org' && /^\/statuses\/\d+\/?$/.test(url.pathname)
    || host === 'truthsocial.com' && /^\/@[\w.-]+\/(?:posts\/)?\d+\/?$/.test(url.pathname);
}

/** Match harmless typography differences, retaining offsets in the original. */
export function anchoredEvidenceRanges(text: string, excerpt: string, include?: (range: [number, number]) => boolean): [number, number][] {
  const value = cleanText(excerpt).trim();
  if (!value) return [];
  const literal = value.split(/\s+/).map(part =>
    [...part].map(char => quotes.get(char) || escapeRegex(char)).join(''),
  ).join('\\s+');
  const prefix = letterOrNumber.test(value[0]) ? '(?<![\\p{L}\\p{N}_])' : '';
  const suffix = letterOrNumber.test(value.at(-1)!) ? '(?![\\p{L}\\p{N}_])' : '';
  const matches = [...text.matchAll(new RegExp('(?=(' + prefix + literal + suffix + '))', 'giu'))]
    .filter(match => !include || include([match.index!, match.index! + match[1].length]));
  const spans = (rows: RegExpMatchArray[]) => rows.map(match => [match.index!, match.index! + match[1].length] as [number, number]);
  if (matches.length === 1) return spans(matches);
  const exact = matches.filter(match => match[1] === value);
  if (exact.length === 1) return spans(exact);
  const candidates = spans(exact.length ? exact : matches);
  const middle = Math.floor(text.length / 2);
  if (candidates.length === 2 && candidates[0][1] <= middle && candidates[1][0] === candidates[0][0] + middle &&
    candidates[1][1] === candidates[0][1] + middle && text.slice(0, middle) === text.slice(middle)) return candidates;
  return [];
}
