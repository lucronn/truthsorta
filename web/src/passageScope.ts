import { anchoredEvidenceRanges, cleanText } from './text';

export const sentenceSegmenter = new Intl.Segmenter('en', {granularity: 'sentence'});
const reporting = /\b(?:said|says|wrote|writes|claimed|claims|alleged|alleges|reported|reports|quote[ds]?)\s*(?:that\s+)?[,:“"'‘\s]*$/i;
const reporter = /^(?!(?:I|we)\b)(?:[\w@.-]+[ \t]+){1,8}(?:said|says|wrote|posted|quoted|reported|claimed|alleged)\b/i;
const negativePrefix = /\b(?:not|never|no evidence|reject|condemn|denounce|disavow|(?:do|did|would|should|could)n['’]t)\s+(?:(?:the|this|that|claims?|calls?|label|idea|to|say|believe|support)\s+)*[,:“"'‘\s]*$/i;
const rejection = /^(?:(?:I|we)\s+(?:(?:strongly|explicitly)\s+)?(?:reject|condemn|denounce|disavow|disagree with)\s+(?:it|this|that|these words|those words|the (?:claim|allegation|quote|statement|language|threat))|(?:this|that|it|(?:this|that|the) (?:claim|allegation|quote))\s+(?:is|was)\s+(?:false|wrong|untrue|misleading|not true|unfounded|a lie))\b/i;
const endorsement = /\b(?:I|we) (?:agree with|endorse|support|stand by) (?:it|that|this|those words|the (?:call|message|claim))\b|\b(?:I|we) agree[.!]/i;
const imageRejection = /\b(?:I|we) (?:strongly )?(?:condemn|reject|denounce|disavow|disagree with) (?:the |this |that )?(?:(?:claim|message|rhetoric|words|threat) (?:in|on) (?:the |this |that )?)?(?:image|graphic|screenshot|meme)\b|\b(?:this|the) (?:image|graphic|screenshot|meme) (?:is|spreads|promotes) (?:false|misleading|hateful|racist)\b/i;
const quotations = /“[^”]*(?:”|$)|"[^"]*(?:"|$)|(?<![\p{L}\p{N}])‘(?:[^’\n]|’(?=\p{L}))+’(?!\p{L})|(?<![\p{L}\p{N}])'(?:[^'\n]|'(?=\p{L}))+'(?!\p{L})|^[ \t]*>[^\n]*/gmu;

function passageScope(text: string, start: number, end: number, segments: Intl.Segments, quotedText: RegExpMatchArray[]) {
  const first = segments.containing(start)!;
  const last = segments.containing(end - 1)!;
  const before = text.slice(first.index, start);
  const after = segments.containing(last.index + last.segment.length);
  const repudiated = !!after && rejection.test(after.segment.trim());
  const quoted = quotedText.some(match =>
    match.index! <= start && end <= match.index! + match[0].length ||
    start <= match.index! && match.index! + match[0].length <= end &&
      reporting.test(text.slice(start, match.index!)));
  const outside = text.slice(start, end).replace(quotations, '').trim();
  const qualified = negativePrefix.test(before) || repudiated || rejection.test(outside);
  const contextual = qualified || !endorsement.test(outside) && (quoted || reporting.test(before) || reporter.test(outside));
  const lastSegment = repudiated ? after : last;
  const quote = text.slice(first.index, lastSegment.index + lastSegment.segment.length).trim();
  return {contextual, qualified, quote: quote.length <= 400 ? quote : undefined};
}

export function findingPassage(text: string, excerpt: string) {
  if (!text.trim() || !excerpt.trim()) return;
  const segments = sentenceSegmenter.segment(text);
  const quoted = [...text.matchAll(quotations)];
  const scopes = new Map<number, ReturnType<typeof passageScope>>();
  function attributable([start, end]: [number, number]) {
    const scope = passageScope(text, start, end, segments, quoted);
    scopes.set(start, scope);
    return !scope.contextual;
  }
  // A clearly quoted occurrence may repeat wording that the author also
  // uses independently. Disambiguate before preferring exact typography.
  const authored = anchoredEvidenceRanges(text, excerpt, attributable);
  if (!scopes.size || !authored.length && [...scopes.values()].some(scope => !scope.contextual)) return;
  const ranges = authored.length ? authored : anchoredEvidenceRanges(text, excerpt);
  if (ranges.length) return {...scopes.get(ranges[0][0])!, ranges};
}

export function rejectsImage(caption: string): boolean {
  const ownWords = cleanText(caption).replace(quotations, ' ').trim();
  return imageRejection.test(ownWords) || /^(?:this|that|it) (?:is|was) (?:false|wrong|untrue|misleading)[.!]?$/i.test(ownWords);
}
