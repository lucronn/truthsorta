import { cleanText } from './text';
import { findingPassage, rejectsImage, sentenceSegmenter as segmenter } from './passageScope';
import { claimQuote } from './claimQuote';
import { cardVerdict, claimRisk, claimRiskLabel, claimTallies, citedSources, claimExplanation, factVerdict, materialClaimIndices, publicExplanation, researchedVerdict, type FactualityRating } from './claimResearch';
import type { FactReview, Harm, HarmFinding, Post, Review, Source } from './types';

export { findingPassage, rejectsImage };

export function impactVersion(review?: Review) {
  return Number(/^impact-v(\d+)$/.exec(review?.harm_composition?.policy_version ?? '')?.[1] ?? 0);
}

export function completedReview(review?: Review): review is Review & {harm: Harm; fact_check: FactReview} {
  if (!review?.harm || !Number.isFinite(review.harm.score) || !review.fact_check || review.error_code) return false;
  const fact = review.fact_check;
  if (!fact.claims.length && fact.fact_check_status === 'insufficient_evidence') return false;
  const inconclusive = new Set(fact.claim_research?.filter(check => check.status === 'inconclusive').map(check => check.claim_index));
  // A legacy contribution alone can belong to an interrupted review.
  const graded = new Set(review.harm_composition?.claim_risks?.filter(risk => risk.points > 0).map(risk => risk.claim_index));
  return materialClaimIndices(fact).every(index => fact.claims[index].verdict !== 'unverifiable' || inconclusive.has(index) || graded.has(index));
}

export interface ReviewNote {
  kind: 'framing' | 'possible' | 'context' | 'limitation';
  label: string;
  text: string;
  quote?: string;
  sources: Source[];
  claimIndices?: number[];
}

export interface ReviewReading {
  note?: ReviewNote;
  scoreState: 'assessed' | 'limited' | 'unavailable';
  scoreLimit?: string;
  hasScoredEvidence?: boolean;
  imageInterpretation?: boolean;
}

export function displayHarm(review: Review | null | undefined, reading: ReviewReading): Harm | undefined {
  const harm = review?.harm;
  if (!harm || !Number.isFinite(harm.score) || reading.scoreState === 'unavailable') return;
  if (harm.score === 0) return reading.scoreState === 'assessed' && reading.hasScoredEvidence !== false ? harm : undefined;
  return reading.hasScoredEvidence ? harm : undefined;
}

export function factBrief(fact: FactReview, review?: Review | null) {
  const points = new Map(review?.harm_composition?.contributions?.map(claim => [claim.claim_index, claim.base_points]));
  const indices = materialClaimIndices(fact);
  const checked = indices.flatMap(index => {
    const claim = fact.claims[index];
    if (claim.verdict !== 'supported' && claim.verdict !== 'disputed' && claim.verdict !== 'mixed') return [];
    const sources = citedSources(fact, claim.source_urls);
    const report = publicExplanation(cleanText(claim.explanation));
    if (!sources.length || !report) return [];
    const score = points.get(index);
    return [{index, report, sources, score, verdict: claim.verdict,
      priority: score ?? (claim.verdict === 'disputed' ? 20 : claim.verdict === 'mixed' ? 10 : 0)}];
  }).sort((a, b) => b.priority - a.priority || a.index - b.index);
  const checkedIndices = new Set(checked.map(claim => claim.index));
  const gaps = indices.flatMap(index => {
    const claim = fact.claims[index];
    if (checkedIndices.has(index) || claim.verdict === 'opinion' || claim.verdict === 'satire') return [];
    return [{index, searched: fact.claim_research?.some(check => check.claim_index === index && check.status === 'inconclusive') === true}];
  });
  const seen = new Set<string>();
  const shown = checked.filter(({report}) => {
    if (seen.has(report)) return false;
    seen.add(report);
    return true;
  }).slice(0, 2);
  return {checked, shown, unresolved: gaps.length, gaps};
}

export function claimCoverage(gaps: {searched: boolean}[]): string {
  const searched = gaps.filter(gap => gap.searched).length;
  const awaiting = gaps.length - searched;
  return [
    awaiting ? `${awaiting} ${awaiting === 1 ? 'claim awaits' : 'claims await'} source verification.` : '',
    searched ? `The public records reviewed did not settle ${searched} ${searched === 1 ? 'claim' : 'claims'}.` : '',
  ].filter(Boolean).join(' ');
}

const confidence = {high: 2, medium: 1, low: 0};
const factualCategories = new Set(['misinformation', 'disinformation']);
const externallyGrounded = new Set(['coded_hate', 'dog_whistle', 'disinformation']);

function framingNotes(text: string, fact: FactReview, imagesAssessed: boolean) {
  const ordered = [...fact.content_harm.findings].sort((a, b) =>
    Number(b.status === 'identified') - Number(a.status === 'identified') || confidence[b.confidence] - confidence[a.confidence]);
  const notes: {finding: HarmFinding; note: ReviewNote}[] = [];
  for (const finding of ordered) {
    const image = finding.evidence_from === 'image';
    const passage = image ? undefined : findingPassage(text, finding.excerpt);
    if (image ? !imagesAssessed : !passage) continue;
    if (image && rejectsImage(text)) {
      notes.push({finding, note: {kind: 'context', label: 'Caption and attachment',
        text: 'The caption challenges the shared image. Its wording matters when attributing the image’s message.',
        quote: [...segmenter.segment(text)].find(s => rejectsImage(s.segment))?.segment.trim(), sources: []}});
      continue;
    }
    if (passage?.contextual) {
      notes.push({finding, note: {kind: 'context', label: 'Passage in context',
        text: passage.qualified
          ? 'The surrounding wording qualifies or rejects this passage. It changes how the allegation should be read.'
          : 'The post quotes or reports these words. The passage alone leaves the sharing author’s stance open.',
        quote: passage.quote, sources: []}});
      continue;
    }
    const textOfFinding = publicExplanation(cleanText(finding.explanation));
    if (!textOfFinding) continue;
    const possible = finding.status === 'possible';
    const sources = citedSources(fact, finding.source_urls);
    if (!possible && (externallyGrounded.has(finding.category) || finding.campaign_scope === 'documented_campaign') && !sources.length) continue;
    if (!possible && finding.category === 'disinformation' && !finding.intent_evidence?.trim()) continue;
    const linked = finding.claim_indices.filter(i => {
      const claim = fact.claims[i];
      return claim && (claim.verdict === 'disputed' || claim.verdict === 'mixed') && citedSources(fact, claim.source_urls).length;
    });
    if (!possible && factualCategories.has(finding.category) && !linked.length) continue;
    notes.push({finding, note: {kind: possible ? 'possible' : 'framing',
      label: possible ? 'Possible reading' : image ? 'Framing in the attachment' : 'Framing',
      text: textOfFinding, quote: passage?.quote,
      sources, claimIndices: linked}});
  }
  return notes;
}

export function groundedFindings(item: Post, review?: Review | null): HarmFinding[] {
  const fact = review?.fact_check;
  if (!fact || review.error_code) return [];
  return framingNotes(cleanText(item.content_text), fact, fact.content_harm.images_assessed && fact.images_included > 0)
    .filter(({note}) => note.kind === 'framing').map(({finding}) => finding);
}

function savedDescription(fact: FactReview, imagesAssessed: boolean): string {
  const summary = publicExplanation(cleanText(fact.summary));
  const describesImage = /\b(?:shows?|showing|depicts?|depicting|displays?|features?)\b/i;
  const generic = /\b(?:benign|no (?:harmful|harm|checkable|verifiable|factual) |nothing to assess)\b/i;
  if (imagesAssessed && generic.test(summary) && !describesImage.test(summary)) {
    for (const field of [fact.content_harm.rationale, fact.explanation, ...fact.content_harm.limitations]) {
      const sentence = [...segmenter.segment(publicExplanation(cleanText(field)))].find(({segment}) => {
        const cue = describesImage.exec(segment);
        return cue && !/\b(?:not|never|no)\s*$/i.test(segment.slice(0, cue.index)) &&
          !/^\s*(?:no(?:ne)?|nothing|only (?:an? )?(?:image|photo|picture)\b)/i.test(segment.slice(cue.index + cue[0].length))
          && segment.trim().length <= 400;
      });
      if (sentence) return sentence.segment.trim();
    }
  }
  return summary || publicExplanation(cleanText(fact.content_harm.rationale));
}

export function reviewedMaterial(item: Post, fact: FactReview) {
  const text = cleanText(item.content_text).trim();
  const words = text.replace(/https?:\/\/\S+/gi, '').replace(/^\s*(?:RT|repost)\s*:\s*/i, '').trim();
  const imagesAssessed = fact.content_harm.images_assessed && fact.images_included > 0;
  return {text, words, imagesAssessed, available: !!words || imagesAssessed};
}

// The applied adjustment can shrink when combined harm reaches 100. The risk itself is out of 60.
export function factualityRisk(review?: Review | null): number | undefined {
  const composition = review?.harm_composition;
  const fact = review?.fact_check;
  if (!fact || composition?.status !== 'complete' || composition.evidence_status === 'unavailable') return;
  const points = composition.factuality_risk;
  if (!Number.isFinite(points) || points < 0 || points > 60) return;
  const claims = materialClaimIndices(fact).map(index => fact.claims[index]);
  if (!claims.some(claim => claim.verdict !== 'opinion' && claim.verdict !== 'satire')) return;
  // Legacy reviews without a sourced conclusion sometimes stored a placeholder zero.
  if (points === 0 && !claims.some(claim => claim.verdict === 'supported' && citedSources(fact, claim.source_urls).length)) return;
  return points;
}

export function factualityRating(item: Post, fact: FactReview, review?: Review | null): FactualityRating {
  const indices = materialClaimIndices(fact);
  if (!indices.length && !reviewedMaterial(item, fact).available) {
    return {label: 'Unassessed', verdict: 'unverifiable' as const};
  }
  if (indices.some(index => claimRisk(review, index))) {
    const single = indices.length === 1 && claimRiskLabel(review, indices[0]);
    if (single) return {label: single, verdict: 'unverifiable' as const};
    const groups = claimTallies(fact, review);
    if (groups.length) return {
      isTally: true,
      label: groups.map(group => group.indices.length + ' ' + group.label).join(' · '),
      verdict: groups[0].verdict,
    };
  }
  return cardVerdict(fact);
}

export function reviewReading(item: Post, review?: Review | null): ReviewReading {
  const fact = review?.fact_check;
  if (!fact || !review.harm || review.error_code || ['skipped', 'unavailable'].includes(review.disposition)) return {scoreState: 'unavailable'};
  const {text, words, imagesAssessed, available} = reviewedMaterial(item, fact);
  const evidence = factBrief(fact, review);
  if (!available) {
    const description = item.media_attachments.length ? 'The attachment was unavailable to the reviewer.'
      : text ? 'Only a link was available as post text. The saved record contains no wording or assessed image from the linked item.'
        : 'The saved review contains no text or assessed image.';
    return {scoreState: 'unavailable', scoreLimit: description, note: {kind: 'limitation', label: 'Review coverage', text: description, sources: []}};
  }

  const notes = framingNotes(text, fact, imagesAssessed);
  const framing = notes.find(({note}) => note.kind === 'framing')?.note ?? notes[0]?.note;
  const groundedContent = fact.content_harm.score > 0 && notes.some(({finding, note}) =>
    note.kind === 'framing' && !factualCategories.has(finding.category));
  const composition = review.harm_composition;
  const groundedCorrection = review.has_scored_evidence == null && !!composition?.factuality_adjustment && evidence.checked.some(({index, verdict}) => {
    if (verdict === 'supported' || !composition.claim_indices.includes(index)) return false;
    const related = notes.filter(({finding}) => finding.claim_indices.includes(index));
    if (related.length && related.every(({note}) => note.kind === 'context')) return false;
    const assertion = fact.claims[index].claim;
    const passage = findingPassage(text, assertion) ?? findingPassage(text, assertion.replace(/[.!?]$/, ''));
    if (passage) return !passage.contextual;
    const matched = claimQuote(assertion, text);
    return matched.scope !== 'passage' || !findingPassage(text, matched.text)?.contextual;
  });
  const indices = materialClaimIndices(fact);
  const zeroSupported = !fact.content_harm.findings.length && indices.every(index => {
    const claim = fact.claims[index];
    return claim.verdict === 'opinion' || claim.verdict === 'satire' ||
      claim.verdict === 'supported' && citedSources(fact, claim.source_urls).length > 0;
  });
  const hasScoredEvidence = review.has_scored_evidence ?? (review.harm.score === 0 ? zeroSupported : groundedContent || groundedCorrection);
  const assessedAttachments = imagesAssessed ? fact.images_included : 0;
  const missingMedia = item.media_attachments.length > assessedAttachments;
  const partial = !!review.highlight_recheck_required || review.harm_composition?.status !== 'complete' ||
    review.harm_composition.evidence_status === 'gaps' || review.harm_composition.evidence_status === 'unavailable' ||
    fact.fact_check_status === 'insufficient_evidence' ||
    fact.verdict === 'unverifiable' && !fact.claims.length && fact.fact_check_status !== 'no_verifiable_claim' ||
    missingMedia || evidence.unresolved > 0 ||
    fact.content_harm.findings.length > 0 && (!framing || framing.kind !== 'framing') ||
    !hasScoredEvidence;
  const imageInterpretation = !words && imagesAssessed && review.has_post_claim === true && !fact.screenshot_transcripts?.length;
  let scoreLimit: string | undefined;
  if (partial) {
    if (missingMedia) {
      scoreLimit = assessedAttachments ? `The review covers ${assessedAttachments} of ${item.media_attachments.length} attachments.`
        : 'The review covers the text only. The attached media could not be assessed.';
    } else if (evidence.gaps.length === 1 && fact.claims[evidence.gaps[0].index].verdict === 'unverifiable') {
      const {index} = evidence.gaps[0];
      const research = fact.claim_research?.find(check => check.claim_index === index);
      scoreLimit = research?.rebuttal?.framing || claimExplanation(fact.claims[index], research, claimRisk(review, index));
    } else if (evidence.gaps.length) scoreLimit = claimCoverage(evidence.gaps);
    else if (framing?.kind === 'context' || framing?.kind === 'possible') scoreLimit = framing.text;
    else if (review.highlight_recheck_required || !hasScoredEvidence) scoreLimit = 'The review could not tie every finding to the author’s words or an assessed image.';
    else if (review.harm_composition?.status !== 'complete') scoreLimit = 'The score covers content harm only. The factual assessment is unavailable.';
    else scoreLimit = publicExplanation(fact.content_harm.limitations[0] || '') || 'The review covers only the available passages and sources.';
  }
  const coverage: ReviewReading = {scoreState: partial ? 'limited' : 'assessed', hasScoredEvidence, imageInterpretation, scoreLimit};
  if (framing) return {...coverage, note: framing};
  const checked = evidence.shown[0];
  if (checked) return {...coverage, note: {kind: 'context', label: imageInterpretation ? 'Image claim · reviewer interpretation' : 'Source check',
    text: checked.report, sources: checked.sources, claimIndices: [checked.index]}};
  const index = indices.find(i => fact.claims[i].verdict === 'unverifiable');
  if (index != null) {
    const claim = fact.claims[index];
    const research = fact.claim_research?.find(check => check.claim_index === index);
    return {...coverage, note: {kind: 'limitation', label: claimRiskLabel(review, index) ?? researchedVerdict(claim.verdict, research),
      text: `Reviewed assertion: “${cleanText(claim.claim).trim()}” ${claimExplanation(claim, research, claimRisk(review, index))}`,
      sources: citedSources(fact, claim.source_urls), claimIndices: [index]}};
  }
  if (fact.content_harm.findings.length) return {...coverage, scoreState: 'limited', note: {kind: 'limitation', label: 'Review coverage',
    text: 'The saved finding could not be tied to a passage or an assessed image in this item.', sources: []}};
  if (!indices.length && fact.claims.length) return coverage;
  return {...coverage, note: {kind: 'context', label: imagesAssessed && !words ? 'Saved image description' : factVerdict(fact) === 'Unverifiable opinion' ? 'Unverifiable opinion' : 'What was reviewed',
    text: savedDescription(fact, imagesAssessed), sources: []}};
}
