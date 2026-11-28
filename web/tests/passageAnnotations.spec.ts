import { test, expect } from '@playwright/test';
import { annotatePassages, passageColor, primaryPassageSignal } from '../src/passageAnnotations';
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

test('equal verdicts can have differing solid gold fills from the saved claim points', () => {
  const text = 'County polling places closed early. The chart uses a July label.';
  const fact = review(text).fact_check!;
  fact.claims = ['County polling places closed early.', 'The chart uses a July label.'].map(claim => ({
    claim, verdict: 'disputed', explanation: 'The record differs.', source_urls: [],
  }));
  fact.content_harm.findings = [];
  const [strong, mild] = annotatePassages(text, fact, [25, 5].map((points, index) => ({
    claim_index: index, verdict: 'disputed', base_points: points, weight: 1, weighted_points: points,
  }))).filter(passage => passage.signals.length);
  const primary = primaryPassageSignal(strong.signals)!;
  expect(primary.kind).toBe('misinfo');
  expect(primary.intensity).toBeGreaterThan(primaryPassageSignal(mild.signals)!.intensity);
  expect(passageColor(primary)).toMatch(/^rgba\(/);
  expect(primaryPassageSignal([{kind: 'hate', intensity: .95, uncertain: true}, primary])).toBe(primary);
});
