import type { ScreenshotTranscript } from './types';

/** Select original characters only. Never turn a model paraphrase into a quote. */
export interface ClaimQuote {
  text: string;
  scope: 'passage' | 'unmatched' | 'image';
  context?: string;
}

const stop = new Set('a an the and or but to of in on at for from with by is are was were be been being that this these those it its as has have had he she they them we i my our his her their says said claims claimed'.split(' '));
// Light normalization for alignment only; displayed text always comes from a slice.
function wordForm(word: string): string {
  let form = word.normalize('NFKC').toLocaleLowerCase('en').replace(/['’]/g, '');
  if (/^(?:\p{L}\.){2,}$/u.test(form)) return form.replaceAll('.', '');
  if (form.length > 6 && form.endsWith('ly')) form = form.slice(0, -2);
  if (form.length > 5 && form.endsWith('ies')) return form.slice(0, -3) + 'y';
  if (form.length > 5 && form.endsWith('ed')) return form.slice(0, -2);
  if (form.length > 6 && form.endsWith('ing')) return form.slice(0, -3);
  if (form.length > 3 && form.endsWith('s') && !/(ss|us|is)$/.test(form)) form = form.slice(0, -1);
  return form;
}
const words = (text: string) => new Set((text.toLocaleLowerCase('en').match(/(?:\p{L}\.){2,}|[\p{L}]+(?:['’][\p{L}]+)?|\d+(?:[.,]\d+)*/gu) || []).filter(w => !stop.has(w)).map(wordForm));
const numbers = (text: string) => new Set(text.match(/\d+(?:[.,]\d+)*/g) || []);
export function containsClaimNumbers(claim: string, passage: string): boolean {
  const found = numbers(passage);
  return [...numbers(claim)].every(number => found.has(number));
}
const refersBack = (text: string) => /^(they|these|those|this|it|he|she|them|their|such)\b/i.test(text.trim());

export function claimQuote(claim: string, original: string, hasImages = false): ClaimQuote {
  const unmatched: ClaimQuote = { text: '', scope: !original.trim() && hasImages ? 'image' : 'unmatched' };
  if (!original.trim() || !claim.trim()) return unmatched;
  const segments = [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(original)];
  const numericAnchors = numbers(claim);
  const source = (start: number, end = start) => original.slice(segments[start].index, segments[end].index + segments[end].segment.length).trim();
  const hasNumbers = (text: string) => {
    const found = numbers(text);
    return [...numericAnchors].every(number => found.has(number));
  };
  function selected(start: number, end: number, narrow = false): ClaimQuote {
    // A following pronoun-led sentence can carry the assertion while its predecessor
    // supplies the subject. Keep that context available without repeating both quotes.
    if (narrow && end === start + 1 && refersBack(claim) && refersBack(source(end))) return { text: source(end), scope: 'passage', context: source(start) };
    return { text: source(start, end), scope: 'passage', ...(start > 0 && refersBack(source(start)) ? { context: source(start - 1) } : {}) };
  }

  // Keep complete sentences, including negation and quoted-speaker attribution.
  // A phrase repeated in different contexts is not a unique alignment.
  const exactMatches = new Map<string, [number, number]>();
  const assertion = claim.trim();
  const wordCharacter = (character: string) => /[\p{L}\p{N}]/u.test(character);
  for (let offset = original.indexOf(assertion); offset >= 0; offset = original.indexOf(assertion, offset + assertion.length)) {
    if (wordCharacter(assertion[0]) && wordCharacter(original[offset - 1] || '') || wordCharacter(assertion.at(-1)!) && wordCharacter(original[offset + assertion.length] || '')) continue;
    const start = segments.findIndex(s => s.index <= offset && s.index + s.segment.length > offset);
    const end = segments.findIndex(s => s.index + s.segment.length >= offset + assertion.length);
    if (hasNumbers(source(start, end))) exactMatches.set(JSON.stringify(selected(start, end)), [start, end]);
  }
  if (exactMatches.size === 1) return selected(...exactMatches.values().next().value!);
  if (exactMatches.size > 1) return unmatched;

  const tokens = words(claim);
  const sentenceTokens = segments.map(s => words(s.segment));
  const weights = new Map([...tokens].map(token => [token, 1 + Math.log((segments.length + 1) / (1 + Math.max(1, sentenceTokens.filter(found => found.has(token)).length)))]));
  const totalWeight = [...weights.values()].reduce((sum, weight) => sum + weight, 0);
  const candidates: { start: number; end: number; score: number }[] = [];
  for (let start = 0; start < segments.length; start++) {
    for (let end = start; end <= Math.min(start + 1, segments.length - 1); end++) {
      const paired = end > start;
      const found = new Set([...sentenceTokens[start], ...sentenceTokens[end]]);
      const matched = [...tokens].filter(token => found.has(token));
      const coverage = matched.reduce((sum, token) => sum + weights.get(token)!, 0) / Math.max(totalWeight, 1);
      if (matched.length < (paired ? 4 : 3) || coverage < (paired ? .6 : matched.length === 3 ? .8 : .65)) continue;
      if (!hasNumbers(source(start, end))) continue;
      // Do not pad a good single-sentence match with unrelated surrounding text.
      if (paired && [start, end].some(index => matched.filter(token => sentenceTokens[index].has(token) && !sentenceTokens[index === start ? end : start].has(token)).length < 2)) continue;
      candidates.push({ start, end, score: coverage - (paired ? .06 : 0) });
    }
  }
  candidates.sort((a, b) => b.score - a.score || (a.end - a.start) - (b.end - b.start) || a.start - b.start);
  const best = candidates[0];
  if (!best || candidates.some(candidate => (candidate.end < best.start || candidate.start > best.end) && best.score - candidate.score < .15)) return unmatched;
  return selected(best.start, best.end, true);
}


const uncertainOCR = /\[unclear\]/i;
export const screenshotAttribution = (transcript: ScreenshotTranscript, imageNumber?: number) =>
  `${imageNumber ? `Image ${imageNumber} · ` : ''}Screenshot transcript · ${transcript.speaker || 'Speaker not visible'}`;

export function screenshotClaimQuote(claim: string, transcripts: ScreenshotTranscript[]) {
  const assertion = claim.replace(/^[^.!?]{1,95}\b(?:asserts?|claims?|alleges?|states?|says?|reports?|writes?|said|reported|claimed|reads?)\s*(?:that\s+|:\s*)/i, '');
  const negations = (value: string) => (value.match(/\b(?:not|no|never|without|neither)\b|n['’]t\b/gi) || []).length;
  const matches = transcripts.flatMap(transcript => {
    // When uncertainty was not localized, show the transcript without assigning the verdict to a span.
    if (transcript.uncertain && !uncertainOCR.test(transcript.text)) return [];
    const quote = claimQuote(assertion, transcript.text);
    if (quote.scope !== 'passage' || uncertainOCR.test(quote.text) || uncertainOCR.test(quote.context || '') ||
        negations(assertion) !== negations(quote.text)) return [];
    return [{transcript, quote}];
  });
  return matches.length === 1 ? matches[0] : undefined;
}
