import { test, expect } from '@playwright/test';
import { annotatePassages, highlightKinds, passageColor, passageLabel, primaryPassageSignal } from '../src/passageAnnotations';
import { factualityColor, severityPalette } from '../src/severity';
import { review } from './fixtures';

test('annotations preserve every character and isolate overlapping claims and harm by sentence', () => {
  const text = '  The bridge cost 12 million.\n\nYou are a worthless fool.\r\nThanks for reading.';
  const fact = review(text).fact_check!;
  fact.claims = [{claim: 'The bridge cost 12 million.', verdict: 'disputed', explanation: 'Cost contradicted.', source_urls: []}];
  fact.content_harm.findings[0].excerpt = 'You are a worthless fool.';
  const passages = annotatePassages(text, fact);
  expect(passages.map(p => p.text).join('')).toBe(text);
  const highlights = passages.filter(p => p.signals.length);
  expect(highlights).toHaveLength(2);
  expect(highlights[0].claims).toHaveLength(1); expect(highlights[0].findings).toHaveLength(0);
  expect(highlights[1].claims).toHaveLength(0); expect(highlights[1].findings).toHaveLength(1);
  fact.content_harm.findings.push({...fact.content_harm.findings[0], category: 'misinformation', excerpt: 'The bridge cost 12 million.'});
  const overlap = annotatePassages(text, fact).filter(p => p.signals.length)[0];
  expect(overlap.claims).toHaveLength(1); expect(overlap.findings).toHaveLength(1); expect(overlap.signals).toHaveLength(1);
});

test('image evidence, changed numbers and repeated excerpts never color unrelated text', () => {
  const text = 'The bridge cost 12 million. Another topic. Another topic.';
  const fact = review(text).fact_check!;
  fact.claims[0].claim = 'The bridge cost 13 million.';
  fact.content_harm.findings[0].excerpt = 'Another topic.';
  expect(annotatePassages(text, fact).filter(p => p.signals.length)).toHaveLength(0);
  fact.content_harm.findings[0].excerpt = 'The bridge cost 12 million.';
  fact.content_harm.findings[0].evidence_from = 'image';
  expect(annotatePassages(text, fact).filter(p => p.signals.length)).toHaveLength(0);
  expect(annotatePassages(text).filter(p => p.signals.length)).toHaveLength(0);
});

test('typographic variants anchor harm to the original cleaned wording', () => {
  const text = 'Put the judge in jail take her to the gallows let’s watch';
  const fact = review(text).fact_check!;
  fact.claims = [];
  Object.assign(fact.content_harm.findings[0], {category: 'incitement', excerpt: text.replace('’', "'")});
  const highlighted = annotatePassages(text + '\ufffc', fact).filter(p => p.signals.length);
  expect(highlighted).toHaveLength(1);
  expect(highlighted[0].signals[0].kind).toBe('violence');
  expect(highlighted[0].text).toBe(text);
  const duplicated = (text + '. ').repeat(2);
  expect(annotatePassages(duplicated, fact).filter(p => p.signals.length)).toHaveLength(2);
});

test('quoted and rejected language is left plain when the author uses the same wording independently', () => {
  const allegation = 'the town cannot survive these families';
  const quoted = 'The columnist said, “' + allegation + '.”';
  const denied = 'I do not believe ' + allegation + '.';
  const authored = 'I stand by my warning: ' + allegation + '.';
  const text = [quoted, denied, authored].join(' ');
  const fact = review(text, 0, 'disputed').fact_check!;
  Object.assign(fact.claims[0], {claim: allegation});
  Object.assign(fact.content_harm.findings[0], {category: 'scapegoating', excerpt: allegation});
  const highlighted = annotatePassages(text, fact).filter(p => p.signals.length);
  expect(highlighted.map(p => p.text)).toEqual([authored]);
  expect(highlighted[0].claims).toHaveLength(1);
  expect(highlighted[0].findings).toHaveLength(1);
  expect(annotatePassages(quoted + ' ' + denied, fact).filter(p => p.signals.length)).toEqual([]);
});

test('the punctuation at the end of a short claim never turns a decimal prefix into an exact match', () => {
  const text = 'The plan cost 4.39.';
  const fact = review(text, 0, 'disputed').fact_check!;
  fact.content_harm.findings = [];
  fact.claims[0].claim = 'The plan cost 4.';
  expect(annotatePassages(text, fact).filter(p => p.signals.length)).toEqual([]);
});

test('severity tint follows content harm while confidence and uncertainty remain separate', () => {
  const text = 'The mayor won the election.';
  const fact = review(text).fact_check!;
  fact.claims = [{claim: text, verdict: 'unverifiable', explanation: 'No result found.', source_urls: []}];
  Object.assign(fact.content_harm.findings[0], {category: 'dog_whistle', status: 'possible', confidence: 'high'});
  fact.content_harm.level = 'low';
  const low = annotatePassages(text, fact)[0];
  expect(low.signals.map(s => s.kind)).toEqual(['hate', 'uncertain']);
  expect(low.signals.every(s => s.uncertain)).toBe(true);
  fact.content_harm.level = 'high';
  const high = annotatePassages(text, fact)[0];
  expect(high.signals[0].intensity).toBeGreaterThan(low.signals[0].intensity);
  expect(high.signals[1].intensity).toBe(low.signals[1].intensity);
  expect(passageColor(primaryPassageSignal(high.signals)!)).not.toBe(passageColor(primaryPassageSignal(low.signals)!));
  expect(high.findings[0].finding.status).toBe('possible');
});

test('supported claims stay neutral unless independently annotated for harm', () => {
  const text = 'The bridge cost 12 million.';
  const fact = review(text).fact_check!;
  fact.claims[0].claim = text;
  fact.content_harm.findings = [];
  const passage = annotatePassages(text, fact)[0];
  expect(passage.claims).toHaveLength(1); expect(passage.signals).toHaveLength(0);
});

test('a claim-indexed archived excerpt attaches the verdict to one authored sentence and keeps screenshot speakers separate', () => {
  const sentence = 'Congratulations to Ava Reyes and Omar Cole on their marathon wins in London tonight.';
  const text = sentence + ' They will be great coaches!';
  const fact = review(text).fact_check!;
  const url = 'https://truthsocial.com/@runner/posts/54321';
  const assertion = 'The post implies that Ava Reyes and Omar Cole each won a marathon in London on the night referenced in the post.';
  fact.claims = [{claim: assertion, verdict: 'supported', explanation: '', source_urls: [url]}];
  fact.sources = [{url, title: 'Original post'}];
  fact.evidence_quotes = [{claim_index: 0, source_url: url, quote: text}];
  fact.content_harm.findings = [];
  const matched = () => annotatePassages(text, fact).filter(p => p.claims.length);
  expect(matched().map(p => [p.text, p.signals])).toEqual([[sentence, []]]);
  fact.claims[0].verdict = 'disputed';
  expect(matched().map(p => [p.text, p.signals[0].kind])).toEqual([[sentence, 'misinfo']]);

  const transcript = {image_index: 0, speaker: '@other_runner', text, uncertain: false};
  fact.screenshot_transcripts = [transcript];
  expect(matched()).toHaveLength(0);
  fact.claims[0].claim = '@other_runner says that they will be great coaches.';
  expect(annotatePassages(text, fact, undefined, transcript).filter(p => p.claims.length).map(p => p.text)).toEqual(['They will be great coaches!']);
});

test('saved factuality points distinguish yellow, red, and orange even for the same verdict', () => {
  const text = 'County polling places closed early. The chart uses a July label.';
  const fact = review(text).fact_check!;
  fact.claims = ['County polling places closed early.', 'The chart uses a July label.'].map(claim => ({
    claim, verdict: 'disputed', explanation: 'The record differs.', source_urls: [],
  }));
  fact.content_harm.findings = [];
  const [strong, mild] = annotatePassages(text, fact, {contributions: [25, 5].map((points, index) => ({
    claim_index: index, verdict: 'disputed', base_points: points, weight: 1, weighted_points: points,
  }))}).filter(passage => passage.signals.length);
  const primary = primaryPassageSignal(strong.signals)!;
  expect(primary.kind).toBe('misinfo');
  expect(primary.intensity).toBeGreaterThan(primaryPassageSignal(mild.signals)!.intensity);
  expect(passageColor(primary)).toContain(severityPalette.high.rgb);
  expect(passageColor(primaryPassageSignal(mild.signals)!)).toContain(severityPalette.none.rgb);
  expect(passageColor({...primary, intensity: .95})).toContain(severityPalette.critical.rgb);
  expect(primaryPassageSignal([{kind: 'hate', intensity: .95, uncertain: true}, primary])).toBe(primary);
  for (const tone of ['lightInk', 'darkInk'] as const) {
    expect(factualityColor('supported')).toContain(severityPalette.none[tone]);
    expect(factualityColor('disputed', 30)).toContain(severityPalette.critical[tone]);
  }
  expect(factualityColor('unverifiable', 30)).toBe(factualityColor('disputed', 30));
  expect(factualityColor('unverifiable', 0)).toBeUndefined();
  expect(factualityColor('unverifiable')).toBeUndefined();
});

test('unsupported highlights keep the evidence gap and use each saved risk even without a harm contribution', () => {
  const claims = ['The bridge is open.', 'The ferry is closed.', 'Repairs start on Friday.'];
  const text = claims.join(' ');
  const fact = review(text).fact_check!;
  fact.claims = claims.map(claim => ({claim, verdict: 'unverifiable', explanation: '', source_urls: []}));
  fact.content_harm.findings = [];
  const marked = annotatePassages(text, fact, {claim_risks: [
    {claim_index: 1, editorial_label: 'lie', points: 25},
    {claim_index: 0, editorial_label: 'unsupported', points: 8},
    {claim_index: 2, editorial_label: 'unsupported', points: 0},
  ]}).filter(passage => passage.signals.length);
  expect(marked.map(passageLabel)).toEqual(['Unsupported · 8/30 risk', 'Lie (editorial) · 25/30 risk', 'Unresolved']);
  for (const passage of marked) {
    expect(passage.signals).toEqual([expect.objectContaining({kind: 'uncertain', uncertain: true})]);
  }
  expect(passageColor(marked[0].signals[0])).toContain(severityPalette.low.rgb);
  expect(passageColor(marked[1].signals[0])).toContain(severityPalette.high.rgb);
  expect(passageColor(marked[2].signals[0])).toContain(highlightKinds.uncertain.rgb);
});
