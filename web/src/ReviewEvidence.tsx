import { savedClaimQuote, screenshotAttribution, screenshotClaimQuote } from './claimQuote';
import { articleVerdict, briefFinding, citedSources, claimExplanation, claimRisk, claimRiskText, hasConclusionEvidence, reportedScope } from './claimResearch';
import { ContextualRebuttal } from './ContextualRebuttal';
import { categoryName, type Passage } from './passageAnnotations';
import { showImageTranscripts } from './readerFeatures';
import { isOriginalStatement, publicationLabel } from './ReviewSources';
import { SearchDetails } from './SearchDetails';
import { numberedImages } from './reviewImages';
import { factualityColor } from './severity';
import { cleanText } from './text';
import type { ClaimRisk, FactReview, HarmFinding, Post, Review } from './types';

function normalized(text: string) {
  return text.normalize('NFC').replaceAll('’', "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
}

export function originalWording(fact: FactReview, index: number, item: Post) {
  const caption = savedClaimQuote(fact, index, cleanText(item.content_text), item.media_attachments.some(m => m.type === 'image'));
  const image = showImageTranscripts && caption.scope !== 'passage'
    ? screenshotClaimQuote(fact.claims[index].claim, fact.screenshot_transcripts || []) : undefined;
  return {quote: image?.quote ?? caption, image};
}

type Wording = ReturnType<typeof originalWording>;

function ClaimPassage({claim, item, wording, foldLongQuote}: {claim: string; item: Post; wording: Wording; foldLongQuote: boolean}) {
  const {quote, image} = wording;
  if (quote.scope !== 'passage') return <p className="claim-original unmatched-claim">
    <span className="quote-attribution">{quote.scope === 'image' ? 'Image interpretation' : 'Paraphrase'}</span>{' · '}
    <span>{claim}</span></p>;
  const number = image && item.media_attachments.filter(media => media.type === 'image').length > 1
    ? numberedImages(item)[image.transcript.image_index] : undefined;
  const account = item.account.acct || item.account.username;
  const attribution = image ? screenshotAttribution(image.transcript, number) : account ? `Original wording · @${account}` : 'Original wording';
  const passage = <blockquote className="claim-quote" aria-label={attribution}><strong>CLAIM: </strong><span>{quote.text}</span></blockquote>;
  return <div className="claim-original">{image && <div className="quote-attribution">{attribution}</div>}
    {foldLongQuote && quote.text.length > 240 ? <details className="long-claim"><summary>Original wording</summary>{passage}</details> : passage}
    {quote.context && <details className="claim-context explanation-panel"><summary>Preceding context</summary><blockquote>{quote.context}</blockquote></details>}
  </div>;
}

function sourcedReport(fact: FactReview, index: number, item: Post, risk?: ClaimRisk) {
  const claim = fact.claims[index];
  const research = fact.claim_research?.find(check => check.claim_index === index);
  if (!hasConclusionEvidence(fact, index)) return research?.status === 'inconclusive'
    ? 'The records reviewed did not settle this claim.' : 'No supporting source was cited.';
  const text = claimExplanation(claim, research, risk);
  const prefix = /^Independent reporting (?:says|reports)(?: that)?\s+/i;
  if (!prefix.test(text)) return text;
  const quotes = fact.evidence_quotes?.filter(quote => quote.claim_index === index && quote.quote.trim()) ?? [];
  const original = normalized(cleanText(item.content_text));
  const reporting = citedSources(fact, claim.source_urls).filter(source => !(isOriginalStatement(source.url) &&
    quotes.some(q => q.source_url === source.url && original.includes(normalized(q.quote)))));
  if (reporting.length !== 1 || isOriginalStatement(reporting[0].url) || !quotes.some(q => q.source_url === reporting[0].url)) return text;
  return text.replace(prefix, publicationLabel(reporting[0].url) + ' reported that ');
}

export function SelectedPassage({passage, attribution, description, showAttribution}: {passage: Passage; attribution: string; description: boolean; showAttribution: boolean}) {
  const contexts = [...new Set(passage.claims.flatMap(c => c.context && c.context !== passage.text ? [c.context] : []))];
  return <section className="selected-evidence" aria-label="Selected passage">
    {showAttribution && <div className="passage-attribution">{attribution}</div>}
    <blockquote className="selected-passage" aria-label={attribution}>{!!passage.claims.length && !description && <strong>CLAIM: </strong>}<span>{passage.text}</span></blockquote>
    {contexts.length > 0 && <details className="passage-context"><summary>Preceding context</summary>{contexts.map(context => <blockquote key={context}>{context}</blockquote>)}</details>}
  </section>;
}

export function ReviewedClaim({item, fact, review, index, passage, wording, continuesQuote, sharedQuote, showVerdict, showReport, foldLongQuote}: {
  item: Post; fact: FactReview; review: Review; index: number; passage?: Passage; wording?: Wording;
  continuesQuote: boolean; sharedQuote: boolean; showVerdict: boolean; showReport: boolean; foldLongQuote: boolean;
}) {
  const claim = fact.claims[index];
  const research = fact.claim_research?.find(check => check.claim_index === index);
  const risk = claimRisk(review, index);
  const points = risk?.points ?? review.harm_composition?.contributions?.find(c => c.claim_index === index)?.base_points;
  let explanation = briefFinding(sourcedReport(fact, index, item, risk));
  const qualification = reportedScope(fact, index)?.qualification;
  if (qualification && !explanation.includes(qualification)) explanation = [explanation, qualification].filter(Boolean).join(' ');
  const verdict = showVerdict && <span className={'claim-verdict verdict-' + claim.verdict}
    style={{color: factualityColor(hasConclusionEvidence(fact, index) ? claim.verdict : 'unverifiable', points)}}>
    {risk ? claimRiskText(risk) : articleVerdict(fact, index)}
  </span>;
  const scope = (sharedQuote || passage && passage.claims.length > 1) &&
    normalized(claim.claim) !== normalized(passage?.text || wording?.quote.text || '');
  // A saved sentence that already attributes the claim can introduce the report directly.
  const attributed = wording?.quote.scope === 'unmatched' && showReport && explanation && !research?.rebuttal &&
    /^(?:Trump|Donald Trump|The (?:post|reply|comment|author|caption)) (?:says|claims|states|asserts|argues|implies|presents|alleges)\b.*[.!?]$/i.test(claim.claim);
  const original = wording && !continuesQuote && !attributed &&
    <ClaimPassage item={item} claim={claim.claim} wording={wording} foldLongQuote={foldLongQuote} />;
  // When several verdicts follow, make clear which assertion each one addresses.
  const introduceClaim = sharedQuote || !showReport || !explanation || (showVerdict && wording?.quote.scope !== 'passage');
  return <article className={'claim' + (passage ? ' passage-claim' : '')} aria-label={'Claim ' + (index + 1)}>
    {introduceClaim && original}
    {scope && <p className="claim-scope"><span className="quote-attribution">Paraphrase</span> · {claim.claim}</p>}
    {research?.rebuttal ? <>
      {verdict}
      <ContextualRebuttal report={research.rebuttal} passage={!!passage} />
    </> : showReport && explanation ? <p>
      {verdict && <>{verdict}. </>}{attributed && claim.claim + ' '}<span>{explanation}</span>
    </p> : verdict}
    {!introduceClaim && original}
  </article>;
}

export function ClaimNotes({fact, review, index, item, passage, wording, sharedQuote}: {fact: FactReview; review?: Review | null; index: number; item: Post; passage?: Passage; wording?: Wording; sharedQuote: boolean}) {
  const claim = fact.claims[index];
  const source = passage?.text ?? wording?.quote.text;
  const paraphrase = !sharedQuote && source && normalized(source) !== normalized(claim.claim) && !(passage && passage.claims.length > 1);
  const research = fact.claim_research?.find(check => check.claim_index === index);
  const risk = claimRisk(review, index);
  const report = sourcedReport(fact, index, item, risk);
  if (fact.context_claim_indices?.includes(index)) {
    return <div className="article-claim-notes" data-context-claim={index} tabIndex={-1}>
      <h4>Background · Claim {index + 1}</h4>
      <p>{claim.claim}</p>
      {report && normalized(report) !== normalized(claim.claim) && <p>{report}</p>}
      <SearchDetails research={research} />
    </div>;
  }
  const longer = briefFinding(report) !== report;
  if (!paraphrase && !longer && !research?.query && !research?.scope) return null;
  const heading = [fact.claims.length > 1 && 'Claim ' + (index + 1), risk && research && articleVerdict(fact, index)].filter(Boolean).join(' · ');
  return <div className="article-claim-notes">
    {heading && <h4>{heading}</h4>}
    {paraphrase && <div className="reviewed-assertion"><strong>Paraphrase.</strong> {claim.claim}</div>}
    {longer && <p>{report}</p>}
    <SearchDetails research={research} />
  </div>;
}

export function ReviewedFinding({finding, verified, passage}: {finding: HarmFinding; verified: boolean; passage?: Passage}) {
  const unconfirmed = !verified && finding.status === 'identified';
  const excerpt = cleanText(finding.excerpt).trim();
  return <article className={'finding-card finding-' + (verified ? 'identified' : 'possible') + (passage ? ' passage-finding' : '')}>
    <div className="finding-heading"><h4>{finding.status === 'possible' && 'Possible '}{categoryName(finding.category)}</h4>
      <span>{unconfirmed ? 'Attribution unconfirmed' : finding.confidence + ' confidence'}</span></div>
    {excerpt && excerpt !== passage?.text.trim() && <>
      {(unconfirmed || finding.evidence_from === 'image') && <div className="finding-evidence-label">{unconfirmed ? 'Reviewer’s excerpt' : 'From the image'}</div>}
      <blockquote>{excerpt}</blockquote>
    </>}
    {!unconfirmed && finding.target && <p className="finding-target"><strong>{verified ? 'Target:' : 'Possible target:'}</strong> {finding.target}</p>}
    <p>{unconfirmed ? 'The excerpt could not be attributed to the author.' : finding.explanation}</p>
    {verified && finding.intent_evidence && <p><strong>Evidence of intent:</strong> {finding.intent_evidence}</p>}
    {verified && finding.campaign_scope && <p className="evidence-note">{({mobilization_call: 'The passage calls for people to take part in harassment.', observed_repetition: 'The review found repeated wording.', documented_campaign: 'The cited sources document campaign activity.'})[finding.campaign_scope]}</p>}
  </article>;
}
