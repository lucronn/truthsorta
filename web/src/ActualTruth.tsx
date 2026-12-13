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
export function ReviewLead({reading, fact, waiting, quoteInArticle}: {reading: ReviewReading; fact?: FactReview | null; waiting: boolean; quoteInArticle: boolean}) {
  if (!fact) return <p>{waiting ? 'Awaiting source verification.' : 'A saved evidence report is unavailable.'}</p>;
  const {note, scoreLimit} = reading;
  const reports = fact.claims.map((claim, index) => claimExplanation(claim, fact.claim_research?.find(check => check.claim_index === index)));
  const contextual = fact.claim_research?.flatMap(check => check.rebuttal ? [check.rebuttal.framing] : []) ?? [];
  const shown = note && !reports.includes(note.text) && !contextual.includes(note.text) &&
    !(note.kind === 'limitation' && note.claimIndices?.length) &&
    !(note.kind === 'context' && note.claimIndices?.length);
  const label = shown && (note.kind === 'possible' || note.label === 'Framing in the attachment' || note.label === 'Caption and attachment') ? note.label : '';
  const limit = scoreLimit && !reports.includes(scoreLimit) && !contextual.includes(scoreLimit) &&
    !(shown && note.text.includes(scoreLimit)) && !/^(?:\d+ claims? awaits?|The public records reviewed did not settle \d+ claims?)/.test(scoreLimit);
  if (!shown && !limit) return null;
  return <div className="article-context">
    {shown && <>
      {note.quote && !quoteInArticle && <blockquote className="article-quote"><q>{note.quote}</q></blockquote>}
      <p>{label && <strong>{label}. </strong>}{note.text}</p>
    </>}
    {limit && <p className="article-limit">{publicExplanation(scoreLimit)}</p>}
  </div>;
}
