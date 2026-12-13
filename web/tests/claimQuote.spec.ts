import { test, expect } from '@playwright/test';
import { claimQuote, savedClaimQuote } from '../src/claimQuote';
import { review } from './fixtures';
import saved from './fixtures/saved-claim-passages.json' with { type: 'json' };

test('reported saved assertions align to distinct verbatim passages with antecedent context', () => {
  expect(claimQuote(saved.claims[5], saved.text)).toEqual({ scope: 'passage', text: saved.expected_passages['6'] });
  expect(claimQuote(saved.claims[6], saved.text)).toEqual({ scope: 'passage', text: saved.expected_passages['7'], context: saved.expected_passages['6'] });
  const fact = review(saved.text).fact_check!;
  fact.claims = saved.claims.map(claim => ({claim, verdict: 'unverifiable', explanation: '', source_urls: []}));
  expect(savedClaimQuote(fact, 5, saved.text)).toEqual({ scope: 'passage', text: saved.expected_passages['6'] });
  expect(savedClaimQuote(fact, 6, saved.text)).toEqual({ scope: 'passage', text: saved.expected_passages['7'], context: saved.expected_passages['6'] });
  for (const assertion of saved.claims) {
    const quote = claimQuote(assertion, saved.text);
    if (quote.scope === 'passage') {
      expect(quote.text).not.toBe(saved.text);
      expect(saved.text).toContain(quote.text);
      if (quote.context) expect(saved.text).toContain(quote.context);
    }
  }
});

test('quotation retains negation, attribution, punctuation and compound assertions', () => {
  const denial = 'The speaker said, “I did not say Apollo 11 landed in 1970.”';
  expect(claimQuote('Apollo 11 landed in 1970', denial)).toEqual({ scope: 'passage', text: denial });
  const compound = 'The plant emitted mercury. It polluted the lake.';
  expect(claimQuote('The plant emitted mercury and polluted the lake.', compound)).toEqual({ scope: 'passage', text: compound });
  expect(claimQuote(compound, compound)).toEqual({ scope: 'passage', text: compound });
});

test('competing passages and repeated phrases with different contexts stay unmatched', () => {
  const similar = 'The council approved a bridge project in April. The council rejected a bridge project in May.';
  expect(claimQuote('The council considered a bridge project.', similar).scope).toBe('unmatched');
  expect(claimQuote('approved the project', 'Alice approved the project. Bob never approved the project.').scope).toBe('unmatched');
  const differentAntecedents = 'The council inspected the school. It was closed after the inspection. The manager inspected the hospital. It was closed after the inspection.';
  expect(claimQuote('It was closed after the inspection.', differentAntecedents).scope).toBe('unmatched');
});

test('missing dates, changed decimal values and partial words cannot manufacture a quote', () => {
  expect(claimQuote('NASA records a lunar landing in July 1970.', 'NASA records a lunar landing in July 1969.').scope).toBe('unmatched');
  expect(claimQuote('GDP growth reached 4.3%', 'GDP growth reached 3.4%.').scope).toBe('unmatched');
  expect(claimQuote('GDP growth reached 4.3', 'GDP growth reached 4.39%.').scope).toBe('unmatched');
  expect(claimQuote('migration', 'Immigration figures were released.').scope).toBe('unmatched');
});

test('unmatched assertions and captions never substitute full text or claim image provenance', () => {
  const original = 'A public speech with context. '.repeat(90);
  expect(claimQuote('An unrelated assertion.', original)).toEqual({ scope: 'unmatched', text: '' });
  expect(claimQuote('An unrelated assertion.', original, true)).toEqual({ scope: 'unmatched', text: '' });
  expect(claimQuote('An image interpretation.', '', true)).toEqual({ scope: 'image', text: '' });
  expect(claimQuote('', original)).toEqual({ scope: 'unmatched', text: '' });
  expect(claimQuote('A missing original.', '')).toEqual({ scope: 'unmatched', text: '' });
});

const archiveURL = 'https://www.trumpstruth.org/statuses/43945';
function savedFact(assertion: string, original: string, excerpt = original, url = archiveURL) {
  const fact = review(original).fact_check!;
  fact.claims = [{claim: assertion, verdict: 'supported', explanation: '', source_urls: [url]}];
  fact.sources = [{url, title: 'Archived post'}];
  fact.evidence_quotes = [{claim_index: 0, source_url: url, quote: excerpt}];
  return fact;
}

test('the saved Louisiana election claim quotes the congratulatory sentence, excluding the prediction and signature', () => {
  const first = 'Congratulations to Gabe Firment and Blake Miguez on their Big Wins in Louisiana tonight.';
  const excerpt = first + ' So proud of them — They will be fantastic new Members of Congress!';
  const original = excerpt + ' President DONALD J. TRUMP';
  const assertion = 'Trump implies that Gabe Firment and Blake Miguez each won a congressional race in Louisiana on the night referenced in the post.';
  const fact = savedFact(assertion, original, excerpt);
  const news = 'https://www.wwno.org/2026-12-12/state-sen-blake-miguez-wins-6th-congressional-district-runoff';
  fact.claims[0].source_urls.unshift(news);
  fact.sources.unshift({url: news, title: 'State Sen. Blake Miguez wins 6th Congressional District runoff'});
  fact.evidence_quotes!.unshift({claim_index: 0, source_url: news, quote: 'Republican state Senator Blake Miguez is going to the U.S. Congress after being elected to Louisiana’s 6th Congressional District in Saturday’s election (Dec. 12).'});
  expect(savedClaimQuote(fact, 0, original)).toEqual({scope: 'passage', text: first});

  const noPrimary = {scope: 'unmatched', text: ''};
  fact.evidence_quotes![1].claim_index = 1;
  expect(savedClaimQuote(fact, 0, original)).toEqual(noPrimary);
  expect(savedClaimQuote(savedFact(assertion, original, excerpt, news), 0, original)).toEqual(noPrimary);
  expect(savedClaimQuote(savedFact(assertion, original, excerpt, 'https://www.trumpstruth.org.example/statuses/43945'), 0, original)).toEqual(noPrimary);
  expect(savedClaimQuote(savedFact(assertion, original, excerpt.replace('Big Wins', 'election result')), 0, original)).toEqual(noPrimary);
});

test('a primary-source copy cannot transfer a verdict across actions, topics, polarity, competing sentences or speakers', () => {
  const assertion = 'The post implies that Ava Reyes and Omar Cole each won a marathon race in London today.';
  const first = 'Ava Reyes and Omar Cole won the London marathon today.';
  for (const original of [
    'Ava Reyes and Omar Cole met in London today to watch the marathon race.',
    'Ava Reyes and Omar Cole won a chess tournament in London today.',
    'Ava Reyes and Omar Cole did not win the London marathon today.',
    'Ava Reyes and Omar Cole could win the London marathon today.',
    'The announcer said, “Ava Reyes and Omar Cole won the London marathon today.”',
    first + ' That claim is false.',
    first + ' In London today, Ava Reyes and Omar Cole won the marathon.',
    'Ava Reyes and Omar Cole won in London today. The tournament brought a crowd. Parking was free. The marathon race starts elsewhere.',
  ]) {
    expect(savedClaimQuote(savedFact(assertion, original), 0, original), original).toEqual({scope: 'unmatched', text: ''});
  }
  const fact = savedFact(assertion, first);
  fact.screenshot_transcripts = [{text: first, image_index: 0, speaker: '@race_reporter', uncertain: false}];
  expect(savedClaimQuote(fact, 0, first, true)).toEqual({scope: 'unmatched', text: ''});
  expect(savedClaimQuote(fact, 0, '', true)).toEqual({scope: 'image', text: ''});

  const switched = 'Omar Cole won the London marathon and Ava Reyes did not.';
  expect(savedClaimQuote(savedFact('Trump implies that Ava Reyes won the London marathon and Omar Cole did not.', switched), 0, switched))
    .toEqual({scope: 'unmatched', text: ''});
  const denial = 'The organizers do not believe Ava Reyes won the London marathon.';
  expect(savedClaimQuote(savedFact('Trump implies that Ava Reyes won the London marathon.', denial), 0, denial))
    .toEqual({scope: 'unmatched', text: ''});
  const noEvidence = savedFact(assertion, 'Ava Reyes and Omar Cole did not win the London marathon today.');
  noEvidence.evidence_quotes = [];
  expect(savedClaimQuote(noEvidence, 0, 'Ava Reyes and Omar Cole did not win the London marathon today.'))
    .toEqual({scope: 'unmatched', text: ''});
});
