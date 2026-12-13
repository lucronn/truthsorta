import { ShieldCheck } from 'lucide-react';
import { claimQuote, screenshotAttribution, screenshotClaimQuote } from './claimQuote';
import { claimExplanation, claimVerdict, reportSentences } from './claimResearch';
import { ContextualRebuttal } from './ContextualRebuttal';
import { categoryName, type Passage } from './passageAnnotations';
import { SourceRefs } from './ReviewSources';
import { SearchDetails } from './SearchDetails';
import { numberedImages } from './reviewImages';
import { findingPassage } from './reviewStatus';
import { factualityColor } from './severity';
import { cleanText } from './text';
import type { FactReview, HarmFinding, Post, Review } from './types';

function Paraphrase({original, assertion}: {original: string; assertion: string}) {
  const normalize = (text: string) => text.normalize('NFC').replaceAll('’', "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  if (normalize(original) === normalize(assertion)) return null;
  return <details className="reviewed-assertion explanation-panel"><summary>Reviewer’s paraphrase</summary><p>{assertion}</p></details>;
}

function ClaimPassage({ claim, item, fact, onShowOriginal }: {
  claim: string; item: Post; fact: FactReview; onShowOriginal: () => void;
}) {
  const original = cleanText(item.content_text);
  let caption = claimQuote(claim, original, item.media_attachments.some(m => m.type === 'image'));
  if (caption.scope === 'unmatched') {
    const match = findingPassage(original, claim) ?? findingPassage(original, claim.replace(/[.!?]$/, ''));
    if (match?.quote && !match.contextual) caption = {scope: 'passage', text: match.quote};
  }
  const image = caption.scope === 'passage' ? undefined : screenshotClaimQuote(claim, fact.screenshot_transcripts || []);
  const quote = image?.quote || caption;
  if (quote.scope === 'image') return <div className="claim-original"><div className="quote-attribution">Image claim · reviewer interpretation</div><h4>{claim}</h4></div>;
  if (quote.scope === 'unmatched') return <div className="claim-original unmatched-claim"><div className="quote-attribution">Reviewed assertion · paraphrase</div><h4>{claim}</h4>{item.media_attachments.some(m => m.type === 'image') && <p className="quote-scope">May refer to an attached image.</p>}{cleanText(item.content_text).trim() && <button className="text-button" onClick={onShowOriginal}>Read original text</button>}</div>;
  const passage = <blockquote className="claim-quote"><strong>CLAIM: </strong><span>{quote.text}</span></blockquote>;
  const number = image && item.media_attachments.filter(media => media.type === 'image').length > 1
    ? numberedImages(item)[image.transcript.image_index] : undefined;
  const account = item.account.acct || item.account.username;
  return <div className="claim-original"><div className={image ? 'quote-attribution' : 'quote-attribution visually-hidden'}>{image ? screenshotAttribution(image.transcript, number) : account ? `Original wording · @${account}` : 'Original wording'}</div>
    {quote.text.length > 650 ? <details className="long-claim"><summary>CLAIM: Read the original wording ({quote.text.length.toLocaleString()} characters)</summary>{passage}</details> : passage}
    {quote.context && <details className="claim-context explanation-panel"><summary>Preceding context</summary><blockquote>{quote.context}</blockquote></details>}
    <Paraphrase original={quote.text} assertion={claim} />
  </div>;
}

export function SelectedPassage({passage, attribution, description, showAttribution}: {passage: Passage; attribution: string; description: boolean; showAttribution: boolean}) {
  const contexts = [...new Set(passage.claims.flatMap(c => c.context && c.context !== passage.text ? [c.context] : []))];
  return <section className="selected-evidence" aria-label="Selected passage">
    <div className={showAttribution ? 'passage-attribution' : 'passage-attribution visually-hidden'}>{attribution}</div>
    <blockquote className="selected-passage">{!!passage.claims.length && !description && <strong>CLAIM: </strong>}<span>{passage.text}</span></blockquote>
    {contexts.length > 0 && <details className="passage-context"><summary>Preceding context</summary>{contexts.map(context => <blockquote key={context}>{context}</blockquote>)}</details>}
  </section>;
}

export function ReviewedClaim({item, fact, review, index, passage, sharedUncertainty, onShowOriginal}: {
  item: Post; fact: FactReview; review: Review; index: number; passage?: Passage; sharedUncertainty: boolean; onShowOriginal: () => void;
}) {
  const claim = fact.claims[index];
  const research = fact.claim_research?.find(check => check.claim_index === index);
  const points = review.harm_composition?.contributions?.find(c => c.claim_index === index)?.base_points;
  const explanation = claimExplanation(claim, research);
  const shared = !passage && sharedUncertainty && claim.verdict === 'unverifiable' && research?.status === 'inconclusive';
  const [reason, ...context] = shared && explanation !== 'The public records reviewed do not settle this claim.' ? reportSentences(explanation) : [];
  const quotes = fact.evidence_quotes?.filter(q => q.claim_index === index) ?? [];
  return <article className={'claim' + (passage ? ' passage-claim' : '')} aria-label={'Claim ' + (index + 1)}>
    <div className="claim-card-heading">
      {!passage && fact.claims.length > 1 && <span>{index + 1} of {fact.claims.length}</span>}
      <span className={'claim-verdict verdict-' + claim.verdict} style={{color: factualityColor(claim.verdict, points)}}>{claimVerdict(fact, index)}</span>
    </div>
    {passage ? <Paraphrase original={passage.text} assertion={claim.claim} />
      : <ClaimPassage claim={claim.claim} item={item} fact={fact} onShowOriginal={onShowOriginal} />}
    {research?.rebuttal ? <ContextualRebuttal report={research.rebuttal} /> : shared ? <>
      {reason && <p>{reason}</p>}
      {context.length > 0 && <details className="claim-assessment explanation-panel"><summary>More on this claim</summary><p>{context.join(' ')}</p></details>}
    </> : passage || (claim.verdict === 'unverifiable' && research?.status !== 'inconclusive') ? <p>{explanation}</p> :
      <details className="claim-assessment explanation-panel"><summary>Why this verdict</summary><p>{explanation}</p>
        {review.harm_composition?.claim_indices.includes(index) && <p className="claim-contribution"><ShieldCheck aria-hidden="true" size={13} />Used in the factuality adjustment</p>}
      </details>}
    {!research?.rebuttal && <SourceRefs urls={claim.source_urls} />}
    {quotes.length > 0 ? <details className="evidence-quotes"><summary>Evidence passages</summary>
      {quotes.map((q, i) => <figure key={i}><blockquote>{q.quote}</blockquote><figcaption><SourceRefs urls={[q.source_url]} /></figcaption></figure>)}
      <SearchDetails research={research} />
    </details> : <SearchDetails research={research} />}
  </article>;
}

export function ReviewedFinding({finding, verified, passage}: {finding: HarmFinding; verified: boolean; passage?: Passage}) {
  const unconfirmed = !verified && finding.status === 'identified';
  const status = unconfirmed ? 'Attribution unconfirmed' : verified ? 'Identified' : 'Possible interpretation';
  const excerpt = cleanText(finding.excerpt).trim();
  return <article className={'finding-card finding-' + (verified ? 'identified' : 'possible') + (passage ? ' passage-finding' : '')}>
    <div className="finding-heading"><h4>{categoryName(finding.category)}</h4>
      <span>{status}{!unconfirmed && ' · ' + finding.confidence + ' confidence'}</span></div>
    {excerpt && excerpt !== passage?.text.trim() && <>
      {(unconfirmed || finding.evidence_from === 'image') && <div className="finding-evidence-label">{unconfirmed ? 'Excerpt recorded by the reviewer' : 'Visible image evidence'}</div>}
      <blockquote>{excerpt}</blockquote>
    </>}
    {!unconfirmed && finding.target && <p className="finding-target"><strong>{verified ? 'Target:' : 'Possible target:'}</strong> {finding.target}</p>}
    <p>{unconfirmed ? 'The saved evidence does not establish that this reading applies to the author’s own words.' : finding.explanation} <SourceRefs urls={finding.source_urls} /></p>
    {verified && finding.intent_evidence && <p><strong>Evidence of intent:</strong> {finding.intent_evidence}</p>}
    {verified && finding.campaign_scope && <p className="evidence-note">{({mobilization_call: 'The passage calls for people to take part in harassment.', observed_repetition: 'The review found repeated wording.', documented_campaign: 'The cited sources document campaign activity.'})[finding.campaign_scope]}</p>}
  </article>;
}
