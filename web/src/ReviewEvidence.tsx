import { savedClaimQuote, screenshotAttribution, screenshotClaimQuote } from './claimQuote';
import { articleVerdict, briefFinding, citedSources, claimExplanation, claimRiskLabel, hasConclusionEvidence, reportedScope } from './claimResearch';
import { ContextualRebuttal } from './ContextualRebuttal';
import { categoryName, type Passage } from './passageAnnotations';
import { isOriginalStatement, publicationLabel } from './ReviewSources';
import { SearchDetails } from './SearchDetails';
import { numberedImages } from './reviewImages';
import { factualityColor } from './severity';
import { cleanText } from './text';
import type { FactReview, HarmFinding, Post, Review } from './types';

function normalized(text: string) {
  return text.normalize('NFC').replaceAll('’', "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
}

export function originalWording(fact: FactReview, index: number, item: Post) {
  const caption = savedClaimQuote(fact, index, cleanText(item.content_text), item.media_attachments.some(m => m.type === 'image'));
  const image = caption.scope === 'passage' ? undefined : screenshotClaimQuote(fact.claims[index].claim, fact.screenshot_transcripts || []);
  return {quote: image?.quote ?? caption, image};
}

type Wording = ReturnType<typeof originalWording>;

function ClaimPassage({claim, item, wording}: {claim: string; item: Post; wording: Wording}) {
  const {quote, image} = wording;
  if (quote.scope !== 'passage') return <div className="claim-original unmatched-claim">
    <span className="quote-attribution">{quote.scope === 'image' ? 'Image interpretation' : 'Paraphrase'}</span>
    <p>{claim}</p></div>;
  const number = image && item.media_attachments.filter(media => media.type === 'image').length > 1
    ? numberedImages(item)[image.transcript.image_index] : undefined;
  const account = item.account.acct || item.account.username;
  const attribution = image ? screenshotAttribution(image.transcript, number) : account ? `Original wording · @${account}` : 'Original wording';
  const passage = <blockquote className="claim-quote" aria-label={attribution}><strong>CLAIM: </strong><span>{quote.text}</span></blockquote>;
  return <div className="claim-original">{image && <div className="quote-attribution">{attribution}</div>}
    {quote.text.length > 650 ? <details className="long-claim"><summary>CLAIM: Read the original wording ({quote.text.length.toLocaleString()} characters)</summary>{passage}</details> : passage}
    {quote.context && <details className="claim-context explanation-panel"><summary>Preceding context</summary><blockquote>{quote.context}</blockquote></details>}
  </div>;
}

function sourcedReport(fact: FactReview, index: number, item: Post) {
  const claim = fact.claims[index];
  const research = fact.claim_research?.find(check => check.claim_index === index);
  if (!hasConclusionEvidence(fact, index)) return research?.status === 'inconclusive'
    ? 'The records reviewed did not settle this claim.' : 'No supporting source was cited.';
  const text = claimExplanation(claim, research);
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

export function ReviewedClaim({item, fact, review, index, passage, wording, continuesQuote, sharedQuote, showVerdict, showReport}: {
  item: Post; fact: FactReview; review: Review; index: number; passage?: Passage; wording?: Wording; continuesQuote: boolean; sharedQuote: boolean; showVerdict: boolean; showReport: boolean;
}) {
  const claim = fact.claims[index];
  const research = fact.claim_research?.find(check => check.claim_index === index);
  const points = review.harm_composition?.contributions?.find(c => c.claim_index === index)?.base_points;
  let explanation = briefFinding(sourcedReport(fact, index, item));
  const qualification = reportedScope(fact, index)?.qualification;
  if (qualification && !explanation.includes(qualification)) explanation = [explanation, qualification].filter(Boolean).join(' ');
  return <article className={'claim' + (passage ? ' passage-claim' : '')} aria-label={'Claim ' + (index + 1)}>
    {showVerdict && <div className="claim-card-heading">
      {(passage ? passage.claims.length : fact.claims.length) > 1 && <span>{index + 1}.</span>}
      <span className={'claim-verdict verdict-' + claim.verdict} style={{color: factualityColor(hasConclusionEvidence(fact, index) ? claim.verdict : 'unverifiable', points)}}>{claimRiskLabel(review, index) ?? articleVerdict(fact, index)}</span>
    </div>}
    {wording && !continuesQuote && <ClaimPassage item={item} claim={claim.claim} wording={wording} />}
    {(sharedQuote || passage && passage.claims.length > 1) && normalized(claim.claim) !== normalized(passage?.text || wording?.quote.text || '') &&
      <p className="claim-scope"><strong>Paraphrase.</strong> {claim.claim}</p>}
    {research?.rebuttal ? <ContextualRebuttal report={research.rebuttal} /> : showReport && explanation && <p>{explanation}</p>}
  </article>;
}

export function ClaimNotes({fact, review, index, item, passage, wording, sharedQuote}: {fact: FactReview; review?: Review | null; index: number; item: Post; passage?: Passage; wording?: Wording; sharedQuote: boolean}) {
  const claim = fact.claims[index];
  const source = passage?.text ?? wording?.quote.text;
  const paraphrase = !sharedQuote && source && normalized(source) !== normalized(claim.claim) && !(passage && passage.claims.length > 1);
  const research = fact.claim_research?.find(check => check.claim_index === index);
  const report = sourcedReport(fact, index, item);
  const longer = briefFinding(report) !== report;
  const researchVerdict = claimRiskLabel(review, index) && articleVerdict(fact, index);
  if (!paraphrase && !longer && !researchVerdict && !research?.query && !research?.scope) return null;
  const heading = [fact.claims.length > 1 && 'Claim ' + (index + 1), researchVerdict].filter(Boolean).join(' · ');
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
