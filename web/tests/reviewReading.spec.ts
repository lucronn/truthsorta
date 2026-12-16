import {expect, test} from '@playwright/test';
import {cardVerdict} from '../src/claimResearch';
import {displayHarm, factBrief, factualityRisk, groundedFindings, reviewReading} from '../src/reviewStatus';
import type {ReviewVerdict, Verdict} from '../src/types';
import {posts, review} from './fixtures';
import {announcementReview, announcementSource} from './fixtures/announcement';

function savedFact(verdicts: Verdict[], overall: ReviewVerdict = 'mixed') {
  const fact = review('A saved fact check.', 0, 'mixed').fact_check!;
  const template = fact.claims[0];
  return {...fact, verdict: overall, claims: verdicts.map((verdict, index) => ({
    ...template, claim: `Saved assertion ${index + 1}.`, verdict,
  }))};
}

test('reported announcements separate what was said from an independently verified action', () => {
  const fact = announcementReview().fact_check!;
  expect(cardVerdict(fact).label).toBe('Announcement corroborated · official change unverified');
  fact.sources.push({...announcementSource, url: 'https://example.org/second-article'});
  fact.claims[0].source_urls.push(fact.sources[1].url);
  expect(cardVerdict(fact).label).toBe('Announcement corroborated · official change unverified');
  fact.claims[0].verdict = 'mixed';
  expect(cardVerdict(fact).label).toBe('Sorta true');
  fact.claims[0].verdict = 'disputed';
  expect(cardVerdict(fact).label).toBe('Disputed');
  const separatelyChecked = savedFact(['supported'], 'supported');
  separatelyChecked.claims[0].explanation = 'The speaker announced an amendment. The signed register confirms it took effect on June 1.';
  expect(cardVerdict(separatelyChecked).label).toBe('Supported');
  separatelyChecked.claims[0].explanation = 'The source quotes the speaker. It cannot verify that the event occurred.';
  expect(cardVerdict(separatelyChecked).label).toBe('Statement corroborated · underlying claim unverified');
});

test('a disputed claim vetoes Sorta true regardless of order, other findings, or a stale overall verdict', () => {
  for (const overall of ['supported', 'mixed', 'disputed'] as const) {
    for (const claims of [['disputed', 'supported'], ['mixed', 'disputed'], ['supported', 'mixed', 'disputed']] as Verdict[][]) {
      const fact = savedFact(claims, overall);
      expect(cardVerdict(fact)).toEqual({verdict: 'disputed', label: 'Disputed'});
    }
  }
  const contextual = savedFact(['unverifiable', 'mixed']);
  const check = {claim_index: 0, status: 'concluded' as const, sources_reviewed: 2, query: 'Records',
    rebuttal: {status: 'disputed_context' as const, framing: 'A benchmark is missing.', baseline: null, counter_context: []}};
  contextual.claim_research = [check];
  expect(cardVerdict(contextual).verdict).toBe('disputed');
  const single = savedFact(['unverifiable']);
  single.claim_research = [check];
  expect(cardVerdict(single).label).toBe('Disputed · Context missing');
  const direct = savedFact(['disputed']);
  direct.claim_research = [{...check, rebuttal: null}];
  expect(cardVerdict(direct).label).toBe('Contradicted by sources');
});

test('a capped harm adjustment never replaces the stored risk or creates a score for an opinion', () => {
  const saved = review(posts[0].content_text, 0, 'disputed');
  Object.assign(saved.harm_composition!, {combined_score: 100, factuality_risk: 58, factuality_adjustment: 45});
  expect(factualityRisk(saved)).toBe(58);
  saved.harm_composition!.status = 'unavailable';
  expect(factualityRisk(saved)).toBeUndefined();
  expect(factualityRisk(review('A preference.', 0, 'opinion'))).toBeUndefined();
  expect(factualityRisk(review('An unresolved claim.', 0, 'unverifiable'))).toBeUndefined();
  expect(factualityRisk(review(posts[0].content_text))).toBe(0);
});

test('a legacy review marks the supported and unresolved breakdown as a tally', () => {
  const fact = savedFact(['supported', 'unverifiable', 'supported', 'unverifiable']);
  fact.verdict = 'unverifiable';
  fact.claim_research = [1, 3].map(claim_index => ({claim_index, query: 'public records', status: 'inconclusive', sources_reviewed: 3}));
  expect(cardVerdict(fact)).toEqual({label: '2 supported · 2 unresolved', verdict: 'unverifiable', isTally: true});
  fact.claims[0].verdict = 'disputed';
  expect(cardVerdict(fact).verdict).toBe('disputed');
});

test('Sorta true requires a supported or mixed assertion linked to its own checked source', () => {
  const fact = savedFact(['mixed', 'supported']);
  expect(cardVerdict(fact)).toEqual({verdict: 'mixed', label: 'Sorta true'});
  fact.claims[0].source_urls = [];
  expect(cardVerdict(fact).label).toBe('Sorta true');
  fact.claims[1].source_urls = ['https://example.org/not-in-the-saved-review'];
  expect(cardVerdict(fact).label).toBe('Awaiting source verification');

  const mixed = savedFact(['mixed']);
  expect(cardVerdict({...mixed, sources_checked: false}).verdict).toBe('unverifiable');
  expect(cardVerdict({...mixed, verification_method: 'no_external_evidence'}).verdict).toBe('unverifiable');
  for (const status of ['incomplete', 'inconclusive'] as const) {
    const claim_research = [{claim_index: 0, status, sources_reviewed: 1, query: 'Records'}];
    expect(cardVerdict({...mixed, claim_research}).verdict).toBe('unverifiable');
  }
  expect(cardVerdict(savedFact([], 'mixed')).label).toBe('No checkable claim identified');
  expect(cardVerdict(savedFact(['supported'], 'supported')).label).toBe('Supported');
  expect(cardVerdict(savedFact(['unverifiable'])).label).toBe('Unresolved');
  expect(cardVerdict(savedFact(['opinion'])).label).toBe('Unverifiable opinion');
  expect(cardVerdict(savedFact(['satire'])).label).toBe('Satire');
});

test('a checked no-claim image has a visible saved observation, while an unseen video and link have no numerical grade', () => {
  const photo = {...posts[1], content_text: ''};
  const reviewed = review('', 1, 'opinion');
  const fact = reviewed.fact_check!;
  Object.assign(fact, {summary: 'The photograph shows water covering a tree-lined park.', fact_check_status: 'no_verifiable_claim'});
  Object.assign(fact.content_harm, {findings: [], score: 0, level: 'none'});
  Object.assign(reviewed.harm!, {score: 0, level: 'none'});
  const image = reviewReading(photo, reviewed);
  expect(image.note).toMatchObject({kind: 'context', label: 'Saved image description', text: fact.summary, sources: []});
  expect(displayHarm(reviewed, image)?.score).toBe(0);
  reviewed.has_scored_evidence = false;
  const unsupported = reviewReading(photo, reviewed);
  expect(unsupported.scoreState).toBe('limited');
  expect(displayHarm(reviewed, unsupported)).toBeUndefined();
  delete reviewed.has_scored_evidence;
  fact.summary = 'No harmful content or verifiable claims detected in an empty-caption photo.';
  fact.explanation = 'The image shows three men in suits on a red carpet. The event and date are not established.';
  expect(reviewReading(photo, reviewed).note?.text).toBe('The image shows three men in suits on a red carpet.');

  fact.content_harm.images_assessed = false;
  fact.images_included = 0;
  const unavailable = reviewReading({...photo, media_attachments: [{type: 'video'}]}, reviewed);
  expect(unavailable.note?.text).toMatch(/attachment was unavailable/i);
  expect(displayHarm(reviewed, unavailable)).toBeUndefined();
  const link = reviewReading({...photo, media_attachments: [], content_text: 'RT: https://example.org/film'}, reviewed);
  expect(link.note?.kind).toBe('limitation');
  expect(displayHarm(reviewed, link)).toBeUndefined();
});

test('a checked graphic without OCR presents an image interpretation and never invents original wording', () => {
  const post = {...posts[1], content_text: ''};
  const reviewed = review('', 1, 'supported');
  reviewed.has_post_claim = true;
  reviewed.fact_check!.content_harm.findings = [];
  reviewed.fact_check!.claims[0].claim = 'Achieved net deregulation.';
  reviewed.fact_check!.screenshot_transcripts = [];
  const reading = reviewReading(post, reviewed);
  expect(reading.imageInterpretation).toBe(true);
  expect(reading.note?.label).toBe('Image claim · reviewer interpretation');
  expect(reading.note?.quote).toBeUndefined();
});

test('a sourced correction is scoped to the saved finding and never inherits another assertion’s source', () => {
  const original = 'The town has no chance if those families stay. The budget also changed.';
  const post = {...posts[0], content_text: original};
  const checked = review(original, 0, 'disputed');
  const fact = checked.fact_check!;
  const source = {url: 'https://example.org/records', title: 'Town records'};
  const unrelated = {url: 'https://example.org/budget', title: 'Budget minutes'};
  fact.sources = [source, unrelated];
  fact.summary = 'Both statements are unverified.';
  fact.claims = [
    {claim: 'The town has no chance if those families stay.', verdict: 'disputed', explanation: 'The records contradict the allegation about the families.', source_urls: [source.url]},
    {claim: 'The budget changed.', verdict: 'supported', explanation: 'The revision appears in the minutes.', source_urls: [unrelated.url]},
  ];
  Object.assign(fact.content_harm.findings[0], {category: 'scapegoating', excerpt: fact.claims[0].claim,
    explanation: 'The post appeals to fear by making the town’s survival depend on removing these families.',
    claim_indices: [0], source_urls: [source.url, 'https://example.org/unretrieved', 'javascript:alert(1)']});
  const reading = reviewReading(post, checked);
  expect(reading.note).toMatchObject({kind: 'framing', quote: fact.claims[0].claim, claimIndices: [0], sources: [source]});
  expect(displayHarm(checked, reading)?.score).toBe(checked.harm!.score);
  const brief = factBrief(fact, checked);
  expect(brief.shown[0].report).toBe(fact.claims[0].explanation);
  expect(brief.shown[0].sources).toEqual([source]);
  fact.content_harm.findings = [];
  expect(reviewReading(post, checked).note?.text).toBe(fact.claims[0].explanation);
});

test('reported, negated and possible language never headlines a positive historical grade by itself', () => {
  const excerpt = 'those families are a danger';
  for (const original of [
    'The columnist said, “those families are a danger.” I reject the allegation.',
    'I do not believe those families are a danger.',
    'A neighbor claimed that those families are a danger.',
  ]) {
    const post = {...posts[0], content_text: original};
    const checked = review(original, 0, 'disputed');
    const fact = checked.fact_check!;
    Object.assign(fact.claims[0], {claim: excerpt});
    Object.assign(fact.content_harm.findings[0], {category: 'scapegoating', excerpt,
      explanation: 'The author endorses the allegation.', claim_indices: [0]});
    const context = reviewReading(post, checked);
    expect(context.note?.quote).toBe(original);
    expect(context.note?.kind).toBe('context');
    expect(context.note?.text).not.toContain('endorses the allegation');
    expect(displayHarm(checked, context)).toBeUndefined();
    expect(groundedFindings(post, checked)).toEqual([]);
  }
  const post = {...posts[0], content_text: 'We all know what that flag means.'};
  const ambiguous = review(post.content_text, 0, 'opinion');
  ambiguous.fact_check!.content_harm.findings[0].status = 'possible';
  const reading = reviewReading(post, ambiguous);
  expect(reading.note?.kind).toBe('possible');
  expect(displayHarm(ambiguous, reading)).toBeUndefined();
});

test('a quote with explicit endorsement differs from a caption that rebuts an attachment', () => {
  const text = 'The columnist said, “Only fools ask for records.” I endorse that message.';
  const post = {...posts[0], content_text: text};
  const endorsed = review(text, 0, 'opinion');
  expect(groundedFindings(post, endorsed)).toHaveLength(1);
  expect(displayHarm(endorsed, reviewReading(post, endorsed))?.score).toBe(endorsed.harm!.score);

  const rebuttal = {...posts[1], content_text: 'I reject the message in this image.'};
  const shared = review(rebuttal.content_text, 1, 'opinion');
  Object.assign(shared.fact_check!.content_harm.findings[0], {evidence_from: 'image', excerpt: 'A derogatory caption in the screenshot.'});
  expect(groundedFindings(rebuttal, shared)).toEqual([]);
  const reading = reviewReading(rebuttal, shared);
  expect(reading.note?.quote).toBe(rebuttal.content_text);
  expect(displayHarm(shared, reading)).toBeUndefined();
});

test('new API attribution takes precedence, while truly unseen material still has no rating', () => {
  const post = {...posts[0], content_text: 'Only fools ask for the record.'};
  const checked = review(post.content_text, 0, 'opinion');
  expect(displayHarm(checked, reviewReading(post, checked))?.score).toBe(checked.harm!.score);
  checked.has_scored_evidence = false;
  const revised = reviewReading(post, checked);
  expect(revised.note?.text).toBe(checked.fact_check!.content_harm.findings[0].explanation);
  expect(displayHarm(checked, revised)).toBeUndefined();
  checked.has_scored_evidence = true;
  expect(displayHarm(checked, reviewReading(post, checked))?.score).toBe(checked.harm!.score);
  expect(displayHarm(checked, reviewReading({...post, content_text: '', media_attachments: []}, checked))).toBeUndefined();
});

test('an inconclusive claim names the actual question and limits a zero score', () => {
  const checked = review(posts[0].content_text, 0, 'unverifiable');
  const fact = checked.fact_check!;
  fact.content_harm.findings = [];
  fact.sources_checked = false;
  fact.claims[0].claim = 'The legislation is moving quickly.';
  fact.summary = 'Both claims have now been proved.';
  checked.harm!.score = 0;
  const reading = reviewReading(posts[0], checked);
  expect(reading.note?.text).toContain(fact.claims[0].claim);
  expect(reading.note?.text).not.toContain(fact.summary);
  expect(reading.note?.sources).toEqual([]);
  expect(displayHarm(checked, reading)).toBeUndefined();
});
