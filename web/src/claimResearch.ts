import { safeUrl } from './text';
import type { ClaimResearch, ClaimRisk, FactReview, HarmComposition, Review, ReviewVerdict, Source, Verdict } from './types';

export function unsupportedRisk(composition: Pick<HarmComposition, 'claim_risks' | 'contributions'> | null | undefined, index: number): ClaimRisk | undefined {
  const risk = composition?.claim_risks?.find(r => r.claim_index === index && r.points > 0);
  if (risk) return risk;
  // Older saved scores have the unweighted points but no editorial assessment.
  const contribution = composition?.contributions?.find(c => c.claim_index === index && c.verdict === 'unverifiable');
  if (contribution && contribution.base_points > 0) {
    return {claim_index: index, editorial_label: 'unsupported', points: contribution.base_points};
  }
}

export function claimRisk(review: Review | undefined | null, index: number) {
  if (review?.fact_check?.claims[index]?.verdict !== 'unverifiable') return;
  return unsupportedRisk(review.harm_composition, index);
}

export function claimRiskText(risk: ClaimRisk, includePoints = true): string {
  const label = risk.editorial_label === 'lie' ? 'Lie' : 'Unsupported';
  return includePoints ? label + ' · ' + risk.points + '/30 risk' : label;
}

export function claimRiskLabel(review: Review | undefined | null, index: number, includePoints = true): string | undefined {
  const risk = claimRisk(review, index);
  return risk && claimRiskText(risk, includePoints);
}

const labels: Record<ReviewVerdict, string> = {
  supported: 'Supported', disputed: 'Disputed', mixed: 'Mixed evidence',
  opinion: 'Unverifiable opinion', satire: 'Satire', unverifiable: 'Unresolved',
  no_verifiable_claim: 'No checkable claim identified',
};

export function researchedVerdict(verdict: ReviewVerdict, research?: ClaimResearch): string {
  if (research?.rebuttal) return {
    disputed_context: 'Disputed · Context missing',
    baseline_documented: 'Baseline documented',
    unverifiable_baseline: 'Unverifiable baseline',
  }[research.rebuttal.status];
  if (verdict === 'disputed' && research?.status === 'concluded') return 'Contradicted by sources';
  if (verdict === 'unverifiable' && research?.status === 'inconclusive') return 'Insufficient public data';
  return labels[verdict];
}

// Quotes, research, risk points and deep links refer to the original array positions.
export function materialClaimIndices(fact?: FactReview | null): number[] {
  return fact?.claims.map((_, index) => index).filter(index => !fact.context_claim_indices?.includes(index)) ?? [];
}

export function factVerdict(fact: FactReview, indices = materialClaimIndices(fact)): string {
  if (!indices.length && fact.claims.length) return 'No substantive claim';
  if (fact.verdict === 'no_verifiable_claim') return labels.no_verifiable_claim;
  if (indices.length === 1) {
    return researchedVerdict(fact.claims[indices[0]].verdict, fact.claim_research?.find(check => check.claim_index === indices[0]));
  }
  if (!fact.claims.length && fact.fact_check_status === 'no_verifiable_claim' && fact.verdict !== 'opinion' && fact.verdict !== 'satire') {
    return labels.no_verifiable_claim;
  }
  if (!fact.claims.length && fact.fact_check_status === 'insufficient_evidence') return labels.unverifiable;
  if (fact.verdict === 'unverifiable' && indices.length && indices.every(index =>
    fact.claims[index].verdict === 'unverifiable' && fact.claim_research?.some(check => check.claim_index === index && check.status === 'inconclusive'))) {
    return 'Insufficient public data';
  }
  return labels[fact.verdict];
}

export function citedSources(fact: FactReview, urls: string[]): Source[] {
  if (!fact.sources_checked || fact.verification_method !== 'web_sources') return [];
  const sources: Source[] = [];
  for (const url of urls) {
    const href = safeUrl(url);
    const saved = href && fact.sources.find(source => safeUrl(source.url) === href);
    if (saved && !sources.some(source => source.url === href)) {
      sources.push({url: href, title: saved.title.trim() || new URL(href).hostname});
    }
  }
  return sources;
}

// Older saved reviews encode the evidentiary scope in prose. Only narrow a supported
// verdict when the review both attributes the statement and explicitly limits verification.
export function reportedScope(fact: FactReview, index: number) {
  const claim = fact.claims[index];
  if (claim?.verdict !== 'supported' || !citedSources(fact, claim.source_urls).length) return;
  const report = publicExplanation(claim.explanation);
  const attributed = /\b(?:repeat(?:s|ed)?|quot(?:e[sd]?|ing)|announc(?:e[sd]?|ement)|declar(?:e[sd]?|ation)|(?:he|she|they) (?:says?|said)|reported (?:that|the statement)|(?:source|article|excerpt|outlet)s? (?:only |merely )?(?:reports?|relays?|recounts?)|(?:confirm\w*|corroborat\w*|document\w*) (?:only )?(?:the |a )(?:public )?statement)\b/i;
  if (!attributed.test(report + ' ' + claim.claim)) return;
  const limits = /\b(?:(?:d(?:o|oes|id)|could|can|would|has|was|is) not|(?:does|did|could|can|is)n['’]t|cannot|unable to|(?:provides?|offers?) no|without|no independent|unverified|unconfirmed|unsubstantiated|unclear whether)\b/i;
  const verification = /\b(?:confirm(?:ation|ed)?|verif(?:y|ied|ication)|corroborat(?:e|ion)|establish(?:ed)?|document(?:ed)?|show(?:s|n)?|demonstrat(?:e|ed)|prove[nd]?|proof|evidence|unverified|unconfirmed|unclear whether)\b/i;
  function qualifications(value: string) {
    return [...sentences.segment(value)].map(s => s.segment.trim()).filter(s => limits.test(s) && verification.test(s)).join(' ');
  }
  const allAttributed = materialClaimIndices(fact).every(index => {
    const saved = fact.claims[index];
    return attributed.test(saved.claim + ' ' + saved.explanation);
  });
  const qualification = qualifications(report) || (allAttributed ? qualifications(fact.summary) : '');
  if (!qualification) return;
  const official = /\b(?:official|formal|legal|administrative)\b/i.test(qualification)
    && /\b(?:effect|record|implement\w*|chang\w*|updat\w*|classification|reclassif\w*)\b/i.test(qualification);
  const announcement = /\b(?:announc\w*|declar\w*)\b/i.test(report + ' ' + claim.claim);
  const subject = announcement ? 'Announcement corroborated' : 'Statement corroborated';
  return {subject, qualification, label: subject + (official ? ' · official change unverified' : ' · underlying claim unverified')};
}

export function claimVerdict(fact: FactReview, index: number) {
  return reportedScope(fact, index)?.label ?? researchedVerdict(fact.claims[index].verdict,
    fact.claim_research?.find(check => check.claim_index === index));
}

export function hasConclusionEvidence(fact: FactReview, index: number) {
  const claim = fact.claims[index];
  const rebuttal = fact.claim_research?.find(check => check.claim_index === index)?.rebuttal;
  return !!rebuttal || !['supported', 'disputed', 'mixed'].includes(claim.verdict) || citedSources(fact, claim.source_urls).length > 0;
}

export function articleVerdict(fact: FactReview, index: number) {
  if (hasConclusionEvidence(fact, index)) return claimVerdict(fact, index);
  return fact.claim_research?.some(check => check.claim_index === index && check.status === 'inconclusive')
    ? 'Insufficient public data' : 'Awaiting source verification';
}

export interface FactualityRating {
  label: string;
  verdict: ReviewVerdict;
  isTally?: boolean;
}

export function cardVerdict(fact: FactReview): FactualityRating {
  const indices = materialClaimIndices(fact);
  if (!indices.length && fact.claims.length) return {label: factVerdict(fact, indices), verdict: 'no_verifiable_claim'};
  const research = new Map(fact.claim_research?.map(check => [check.claim_index, check]));
  const first = indices[0];
  const single = indices.length === 1 ? fact.claims[first] : undefined;
  if (single && !hasConclusionEvidence(fact, first)) return {label: articleVerdict(fact, first), verdict: 'unverifiable'};
  const check = single && research.get(first);
  const disputed = fact.verdict === 'disputed' || indices.some(index =>
    fact.claims[index].verdict === 'disputed' || research.get(index)?.rebuttal?.status === 'disputed_context');
  if (disputed) {
    const precise = check?.rebuttal?.status === 'disputed_context' ||
      (single?.verdict === 'disputed' && check?.status === 'concluded' && !check.rebuttal);
    return {verdict: 'disputed', label: precise ? researchedVerdict('disputed', check) : labels.disputed};
  }

  const label = factVerdict(fact, indices);
  if (fact.verdict === 'unverifiable' && indices.some(index => fact.claims[index].verdict === 'unverifiable')
      && indices.some(index => fact.claims[index].verdict !== 'unverifiable')) {
    const groups = claimTallies(fact);
    const unresolved = groups.filter(group => group.verdict === 'unverifiable').reduce((sum, group) => sum + group.indices.length, 0);
    const outcomes = groups.filter(group => group.verdict !== 'unverifiable').map(group => `${group.indices.length} ${group.label}`);
    return {verdict: 'unverifiable', isTally: true, label: [...outcomes, `${unresolved} unresolved`].join(' · ')};
  }
  if (label === labels.supported && indices.every(index => fact.claims[index].verdict === 'supported')) {
    const scope = indices.map(index => reportedScope(fact, index)).find(Boolean);
    if (scope) return {verdict: 'supported', label: scope.label};
  }
  if (label === labels.mixed || (label === labels.supported && indices.some(index => fact.claims[index].verdict === 'mixed'))) {
    if (!indices.length || fact.fact_check_status === 'no_verifiable_claim') {
      return {verdict: 'no_verifiable_claim', label: labels.no_verifiable_claim};
    }
    const hasEvidence = indices.some(index => {
      const claim = fact.claims[index];
      const saved = research.get(index);
      return (claim.verdict === 'supported' || claim.verdict === 'mixed') && !!claim.claim.trim() &&
        (!saved || (saved.status === 'concluded' && !saved.rebuttal)) && citedSources(fact, claim.source_urls).length > 0;
    });
    if (hasEvidence) return {verdict: 'mixed', label: 'Sorta true'};
    const exhausted = indices.every(index => research.get(index)?.status === 'inconclusive');
    return {verdict: 'unverifiable', label: exhausted ? 'Insufficient public data' : 'Awaiting source verification'};
  }
  const verdict = fact.verdict === 'no_verifiable_claim' ? fact.verdict : single?.verdict ?? fact.verdict;
  return {verdict, label};
}

export function claimTallies(fact: FactReview, review?: Review | null) {
  const groups = new Map<string, {label: string; verdict: Verdict; indices: number[]}>();
  const order: Verdict[] = ['disputed', 'mixed', 'unverifiable', 'supported', 'opinion', 'satire'];
  materialClaimIndices(fact).forEach(index => {
    const claim = fact.claims[index];
    const research = fact.claim_research?.find(check => check.claim_index === index);
    const verdict = hasConclusionEvidence(fact, index) ? claim.verdict : 'unverifiable';
    const risk = claimRisk(review, index);
    const label = risk ? claimRiskText(risk, false).toLowerCase()
      : verdict === 'unverifiable' || verdict === 'opinion' || research?.rebuttal
      ? articleVerdict(fact, index).toLowerCase() : reportedScope(fact, index)?.subject.toLowerCase() ?? verdict;
    const group = groups.get(label) ?? {label, verdict, indices: []};
    group.indices.push(index);
    groups.set(label, group);
  });
  const lies = groups.get('lie');
  if (lies && lies.indices.length > 1) lies.label = 'lies';
  return [...groups.values()].sort((a, b) => order.indexOf(a.verdict) - order.indexOf(b.verdict));
}

const sentences = new Intl.Segmenter('en', {granularity: 'sentence'});
export const reportSentences = (text: string) => [...sentences.segment(text)].map(({segment}) => segment.trim());

export function briefFinding(report: string) {
  if (report.length <= 380) return report;
  const [first, ...rest] = reportSentences(report);
  const qualification = /\b(?:but|however|although|unclear|unverified|unconfirmed|cannot|could not|does not|did not|has not|no evidence|only|except(?:ions?)?|unless|exclud(?:e[ds]?|ing)|limited to|subject to|provided that|conditional on|as of|preliminary|provisional)\b/i;
  return [first, ...rest.filter(sentence => qualification.test(sentence))].join(' ');
}
const stockLimitation = /^(?:(?:the )?(?:available |saved |public |reviewed )?(?:evidence|records|sources)(?: reviewed)? (?:did not|does not|do not|cannot|could not) (?:establish|settle|resolve|verify|confirm) (?:this|the|that) (?:assertion|claim|allegation)|(?:the )?(?:available |reviewed |saved )?records contain no decisive record|(?:the )?claim (?:remains unverified|could not be verified)|(?:the )?evidence (?:is |remains )?inconclusive|pending review|awaiting source verification|insufficient public data)[.!?]?$/i;

export function publicExplanation(text: string): string {
  const narrative = text.replace(/\b(?:search(?: query)?|query(?: [AB])?|baseline_query|counter_query)\s*:[^\n]*/gi, '').trim();
  const unique = new Set<string>();
  for (const {segment} of sentences.segment(narrative)) {
    const cleaned = segment.trim()
      .replace(/\s*[,;(–—-]?\s*\b(?:agent_(?:timeout|failed|invalid_response)|evidence_unavailable|review_quota_exhausted)\b.*$/i, '').trim()
      .replace(/\b(?:the )?(?:follow-up|first|initial|prior) search found no\b/gi, 'The available records contain no')
      .replace(/\b(?:the )?(?:follow-up|first|initial|prior) search (?:did not|failed to) (?:find|locate|identify)\b/gi, 'The records reviewed did not include')
      .replace(/\b(?:the )?(?:follow-up|first|initial|prior) search (?:did not|failed to)\b/gi, 'The available records do not')
      .replace(/\b(?:the )?(?:follow-up|first|initial|prior) search left this unresolved\b/gi, 'The available records do not settle this claim');
    if (cleaned) unique.add(cleaned);
  }
  return [...unique].join(' ');
}

export function claimExplanation(claim: FactReview['claims'][number], research?: ClaimResearch, risk?: ClaimRisk): string {
  const report = publicExplanation(claim.explanation);
  if (claim.verdict !== 'unverifiable') {
    return report || (claim.verdict === 'opinion' ? 'This passage expresses a judgment that records cannot verify.' : '');
  }
  const specific = reportSentences(report).filter(sentence => !stockLimitation.test(sentence)).join(' ');
  if (risk) {
    if (specific) return specific;
    const count = research?.sources_reviewed;
    if (count) return count === 1 ? 'The source reviewed did not establish this claim.'
      : `None of the ${count} sources reviewed established this claim.`;
    return claim.source_urls.length ? 'The cited material leaves this claim unresolved.' : 'The review cites no supporting evidence for this assertion.';
  }
  if (research?.status === 'inconclusive') return specific || 'The public records reviewed do not settle this claim.';
  return specific ? 'Awaiting source verification. ' + specific : 'Awaiting source verification.';
}
