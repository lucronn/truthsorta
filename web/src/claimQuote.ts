import { citedSources } from './claimResearch';
import { findingPassage, sentenceSegmenter } from './passageScope';
import { anchoredEvidenceRanges, isOriginalStatement, safeUrl } from './text';
import type { FactReview, ScreenshotTranscript } from './types';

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
  const segments = [...sentenceSegmenter.segment(original)];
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

const irregularVerbs = new Map(Object.entries({
  won: 'win', winning: 'win', lost: 'lose', paid: 'pay', spent: 'spend', sold: 'sell',
  bought: 'buy', built: 'build', rose: 'rise', fell: 'fall', grew: 'grow', led: 'lead',
}));
const predicateForms = new Set(irregularVerbs.values());
const anchorNoise = new Set(['each', 'both', 'post', 'assertion', 'referenc', 'reference']);
const timeWords = new Set(['day', 'night', 'today', 'tomorrow', 'yesterday', 'week', 'month', 'year']);
const negations = (value: string) => (value.match(/\b(?:not|no|never|without|neither|cannot)\b|n['’]t\b/gi) || []).length;
const hypothetical = /\b(?:if|unless|might|could|would|will|should)\b/i;

function evidenceTerms(text: string) {
  const terms = new Set<string>(), names = new Set<string>(), predicates = new Set<string>();
  for (const [token] of text.matchAll(/[\p{L}]+(?:['’][\p{L}]+)?|\d+(?:[.,]\d+)*/gu)) {
    const lower = token.toLocaleLowerCase('en');
    if (stop.has(lower)) continue;
    const form = irregularVerbs.get(lower) ?? (lower === 'tonight' ? 'night' : wordForm(lower));
    if (anchorNoise.has(form)) continue;
    terms.add(form);
    if (predicateForms.has(form) || /(?:ed|ing)$/i.test(token)) predicates.add(form);
    else if (/^\p{Lu}/u.test(token)) names.add(form);
  }
  return {terms, names, predicates};
}

function hasTopic(terms: Set<string>, topic: string) {
  if (terms.has(topic)) return true;
  // Institutional names and their adjectives, e.g. Congress / congressional.
  return ['al', 'ional'].some(suffix => topic.endsWith(suffix) && topic.length - suffix.length >= 5 && terms.has(topic.slice(0, -suffix.length)));
}

/** A saved source excerpt can identify the original even when the reviewer paraphrased it. */
export function savedClaimQuote(fact: FactReview, index: number, original: string, hasImages = false): ClaimQuote {
  const claim = fact.claims[index];
  const direct = claimQuote(claim?.claim || '', original, hasImages);
  if (!claim || !original.trim()) return direct;
  const literal = claim.claim.trim().replace(/[.!?]$/, '');
  if (direct.scope === 'passage' && anchoredEvidenceRanges(original, literal).length) return direct;
  if (direct.scope === 'unmatched') {
    const match = findingPassage(original, claim.claim) ?? findingPassage(original, literal);
    if (match?.quote && !match.contextual && containsClaimNumbers(claim.claim, match.quote)) return {scope: 'passage', text: match.quote};
  }
  const assertion = claim.claim.replace(/^(?:(?:donald (?:j\. )?)?trump|the (?:post|author|writer))\s+(?:implies|suggests|claims|asserts|states|says|reports)\s+(?:that\s+)?/i, '');
  const expected = evidenceTerms(assertion);
  const negativeClaim = negations(assertion);
  const sources = new Set(citedSources(fact, claim.source_urls).map(source => source.url).filter(isOriginalStatement));
  const quotes = fact.evidence_quotes?.filter(q => q.claim_index === index && sources.has(safeUrl(q.source_url) || ''));
  if (!quotes?.length) {
    if (direct.scope !== 'passage') return direct;
    // Negation in a later, unrelated clause does not reverse the matched statement.
    const contradicts = negativeClaim !== negations(direct.text) && (negativeClaim > 0 ||
      direct.text.split(/[,;—]|\b(?:but|although|whereas)\b/i).some(clause => negations(clause) &&
        [...evidenceTerms(clause).terms].some(term => expected.terms.has(term))));
    if (contradicts || findingPassage(original, direct.text)?.contextual) return {scope: 'unmatched', text: ''};
    return direct;
  }

  // Only select a complete sentence from a uniquely located, claim-specific source excerpt.
  // Wider copies can cover several claims, so a name or date alone cannot choose a sentence.
  const ranges = quotes.flatMap(q => {
    const matches = anchoredEvidenceRanges(original, q.quote);
    if (matches.length !== 1) return [];
    const [start, end] = matches[0];
    const excerpt = original.slice(start, end);
    // A second sentence may identify the subject matter, but a whole copied article cannot.
    const context = [...sentenceSegmenter.segment(excerpt)].length <= 2 ? evidenceTerms(excerpt).terms : undefined;
    return [{start, end, context}];
  });
  const topics = [...expected.terms].filter(term => !expected.names.has(term) && !expected.predicates.has(term) && !timeWords.has(term) && !/^\d/.test(term));
  const literalAssertion = assertion.trim().replace(/[.!?]$/, '');
  const candidates: string[] = [];
  for (const {segment, index: offset} of sentenceSegmenter.segment(original)) {
    const sentence = segment.trim();
    const start = offset + segment.indexOf(sentence);
    const enclosing = ranges.filter(range => range.start <= start && start + sentence.length <= range.end);
    if (!sentence || !enclosing.length) continue;
    // With negation, reordered subjects can reverse the meaning even with identical words.
    if (!containsClaimNumbers(assertion, sentence) || negativeClaim !== negations(sentence) ||
        negativeClaim > 0 && !anchoredEvidenceRanges(sentence, literalAssertion).length ||
        hypothetical.test(assertion) !== hypothetical.test(sentence) || sentence.endsWith('?') !== assertion.trim().endsWith('?')) continue;
    const found = evidenceTerms(sentence);
    const shared = [...expected.terms].filter(term => found.terms.has(term));
    if (shared.length < 3 || shared.length / expected.terms.size < .65 || shared.length / found.terms.size < .35 ||
        [...expected.names, ...expected.predicates].some(term => !found.terms.has(term))) continue;
    const content = shared.filter(term => !expected.names.has(term) && !found.names.has(term) && !timeWords.has(term) && !/^\d/.test(term));
    if (content.length < (expected.predicates.size ? 1 : 2)) continue;
    if (topics.length && !topics.some(topic => hasTopic(found.terms, topic))) {
      const otherTerms = [...found.terms].filter(term => !expected.terms.has(term) && !found.names.has(term));
      if (otherTerms.length > 1 || !enclosing.some(({context}) => context && topics.some(topic => hasTopic(context, topic)))) continue;
    }
    const attributed = findingPassage(original, sentence);
    if (!attributed || attributed.contextual || attributed.ranges.length !== 1 ||
        fact.screenshot_transcripts?.some(transcript => anchoredEvidenceRanges(transcript.text, sentence).length)) continue;
    candidates.push(sentence);
  }
  return candidates.length === 1 ? {scope: 'passage', text: candidates[0]} : {scope: 'unmatched', text: ''};
}

const uncertainOCR = /\[unclear\]/i;
export const screenshotAttribution = (transcript: ScreenshotTranscript, imageNumber?: number) =>
  `${imageNumber ? `Image ${imageNumber} · ` : ''}Screenshot transcript · ${transcript.speaker || 'Speaker not visible'}`;

export function screenshotClaimQuote(claim: string, transcripts: ScreenshotTranscript[]) {
  const assertion = claim.replace(/^[^.!?]{1,95}\b(?:asserts?|claims?|alleges?|states?|says?|reports?|writes?|said|reported|claimed|reads?)\s*(?:that\s+|:\s*)/i, '');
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
