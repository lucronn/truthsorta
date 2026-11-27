import { test, expect } from '@playwright/test';
import { claimQuote } from '../src/claimQuote';
import saved from './fixtures/saved-claim-passages.json' with { type: 'json' };

test('reported saved assertions align to distinct verbatim passages with antecedent context', () => {
  expect(claimQuote(saved.claims[5], saved.text)).toEqual({ scope: 'passage', text: saved.expected_passages['6'] });
  expect(claimQuote(saved.claims[6], saved.text)).toEqual({ scope: 'passage', text: saved.expected_passages['7'], context: saved.expected_passages['6'] });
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
