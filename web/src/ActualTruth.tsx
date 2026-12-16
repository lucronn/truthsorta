import { claimExplanation, publicExplanation, reportSentences } from './claimResearch';
import type { ReviewReading } from './reviewStatus';
import type { FactReview } from './types';

export function quoteAlreadyShown(quote: string | undefined, passages: string[]) {
  if (!quote?.trim()) return false;
  const normalize = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim();
  const originals = passages.map(normalize);
  return reportSentences(quote).every(sentence => originals.some(original => original.includes(normalize(sentence))));
}

/** Additional editorial context. Each claim's sourced conclusion appears with its wording. */
export function ReviewContext({reading, fact, waiting, quoteInArticle}: {reading: ReviewReading; fact?: FactReview | null; waiting: boolean; quoteInArticle: boolean}) {
  if (!fact) return <p>{waiting ? 'Awaiting source verification.' : 'The review is unavailable.'}</p>;
  const {note, scoreLimit} = reading;
  const reports = fact.claims.map((claim, index) => claimExplanation(claim, fact.claim_research?.find(check => check.claim_index === index)));
  reports.push(...(fact.claim_research?.flatMap(check => check.rebuttal ? [check.rebuttal.framing] : []) ?? []));
  const covered = new Set(reports.flatMap(reportSentences));
  const inClaim = note?.claimIndices?.length && (note.kind === 'limitation' || note.kind === 'context');
  const shown = note && !inClaim ? reportSentences(note.text).filter(sentence => !covered.has(sentence)).join(' ') : '';
  const paragraph = note?.kind === 'framing'
    ? shown.replace(/^(Labels|Portrays|Depicts|Encourages|Accuses|Mocks|Demeans)\b/, verb => 'The wording ' + verb.toLowerCase())
    : shown;
  const label = note?.kind === 'possible' ? 'Possible reading' : note?.label === 'Framing in the attachment' ? 'In the attachment' : '';
  if (shown) reportSentences(shown).forEach(sentence => covered.add(sentence));
  const limit = scoreLimit && !/^(?:\d+ claims? awaits?|The public records reviewed did not settle \d+ claims?)/.test(scoreLimit)
    ? reportSentences(publicExplanation(scoreLimit)).filter(sentence => !covered.has(sentence)).join(' ') : '';
  if (!shown && !limit) return null;
  return <div className="article-context">
    {shown && <>
      <p>{label && <strong>{label}. </strong>}{paragraph}</p>
      {note?.quote && !quoteInArticle && <blockquote className="article-quote"><q>{note.quote}</q></blockquote>}
    </>}
    {limit && <p className="article-limit">{limit}</p>}
  </div>;
}
