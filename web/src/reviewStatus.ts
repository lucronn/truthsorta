import { anchoredEvidenceRanges, cleanText } from './text';
import { claimQuote } from './claimQuote';
import { cardVerdict, citedSources, claimExplanation, factVerdict, publicExplanation, researchedVerdict } from './claimResearch';
import type { FactReview, Harm, HarmFinding, Post, Review, Source } from './types';

export function completedReview(review?: Review): review is Review & {harm: Harm; fact_check: FactReview} {
  if (!review?.harm || !Number.isFinite(review.harm.score) || !review.fact_check || review.error_code) return false;
  const fact = review.fact_check;
  if (!fact.claims.length && fact.fact_check_status === 'insufficient_evidence') return false;
  const inconclusive = new Set(fact.claim_research?.filter(check => check.status === 'inconclusive').map(check => check.claim_index));
  return fact.claims.every((claim, index) => claim.verdict !== 'unverifiable' || inconclusive.has(index));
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
  const checked = fact.claims.flatMap((claim, index) => {
    if (claim.verdict !== 'supported' && claim.verdict !== 'disputed' && claim.verdict !== 'mixed') return [];
    const sources = citedSources(fact, claim.source_urls);
    const report = publicExplanation(cleanText(claim.explanation));
    if (!sources.length || !report) return [];
    const links = sources.slice(0, 2).map(source => [source.url, source.title] as [string, string]);
    const score = points.get(index);
    return [{index, report, sources, links, score, verdict: claim.verdict,
      priority: score ?? (claim.verdict === 'disputed' ? 20 : claim.verdict === 'mixed' ? 10 : 0)}];
  }).sort((a, b) => b.priority - a.priority || a.index - b.index);
  const checkedIndices = new Set(checked.map(claim => claim.index));
  const gaps = fact.claims.flatMap((claim, index) => {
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

const segmenter = new Intl.Segmenter('en', {granularity: 'sentence'});
const reporting = /\b(?:said|says|wrote|writes|claimed|claims|alleged|alleges|reported|reports|quote[ds]?)\s*(?:that\s+)?[,:“"'‘\s]*$/i;
const reporter = /^(?!(?:I|we)\b)(?:[\w@.-]+[ \t]+){1,8}(?:said|says|wrote|posted|quoted|reported|claimed|alleged)\b/i;
const negativePrefix = /\b(?:not|never|no evidence|reject|condemn|denounce|disavow|(?:do|did|would|should|could)n['’]t)\s+(?:(?:the|this|that|claims?|calls?|label|idea|to|say|believe|support)\s+)*[,:“"'‘\s]*$/i;
const rejection = /^(?:(?:I|we)\s+(?:(?:strongly|explicitly)\s+)?(?:reject|condemn|denounce|disavow|disagree with)\s+(?:it|this|that|these words|those words|the (?:claim|allegation|quote|statement|language|threat))|(?:this|that|it|(?:this|that|the) (?:claim|allegation|quote))\s+(?:is|was)\s+(?:false|wrong|untrue|misleading|not true|unfounded|a lie))\b/i;
const endorsement = /\b(?:I|we) (?:agree with|endorse|support|stand by) (?:it|that|this|those words|the (?:call|message|claim))\b|\b(?:I|we) agree[.!]/i;
const imageRejection = /\b(?:I|we) (?:strongly )?(?:condemn|reject|denounce|disavow|disagree with) (?:the |this |that )?(?:(?:claim|message|rhetoric|words|threat) (?:in|on) (?:the |this |that )?)?(?:image|graphic|screenshot|meme)\b|\b(?:this|the) (?:image|graphic|screenshot|meme) (?:is|spreads|promotes) (?:false|misleading|hateful|racist)\b/i;
const quotations = /“[^”]*(?:”|$)|"[^"]*(?:"|$)|(?<![\p{L}\p{N}])‘(?:[^’\n]|’(?=\p{L}))+’(?!\p{L})|(?<![\p{L}\p{N}])'(?:[^'\n]|'(?=\p{L}))+'(?!\p{L})|^[ \t]*>[^\n]*/gmu;

function passageScope(text: string, start: number, end: number, segments: Intl.Segments, quotedText: RegExpMatchArray[]) {
  const first = segments.containing(start)!;
  const last = segments.containing(end - 1)!;
  const before = text.slice(first.index, start);
  const after = segments.containing(last.index + last.segment.length);
  const repudiated = !!after && rejection.test(after.segment.trim());
  const quoted = quotedText.some(match =>
    match.index! <= start && end <= match.index! + match[0].length ||
    start <= match.index! && match.index! + match[0].length <= end &&
      reporting.test(text.slice(start, match.index!)));
  const outside = text.slice(start, end).replace(quotations, '').trim();
  const qualified = negativePrefix.test(before) || repudiated || rejection.test(outside);
  const contextual = qualified || !endorsement.test(outside) && (quoted || reporting.test(before) || reporter.test(outside));
  const lastSegment = repudiated ? after : last;
  const quote = text.slice(first.index, lastSegment.index + lastSegment.segment.length).trim();
  return {contextual, qualified, quote: quote.length <= 400 ? quote : undefined};
}

export function findingPassage(text: string, excerpt: string) {
  if (!text.trim() || !excerpt.trim()) return;
  const segments = segmenter.segment(text);
  const quoted = [...text.matchAll(quotations)];
  const scopes = new Map<number, ReturnType<typeof passageScope>>();
  function attributable([start, end]: [number, number]) {
    const scope = passageScope(text, start, end, segments, quoted);
    scopes.set(start, scope);
    return !scope.contextual;
  }
  // A clearly quoted occurrence may repeat wording that the author also
  // uses independently. Disambiguate before preferring exact typography.
  const authored = anchoredEvidenceRanges(text, excerpt, attributable);
  if (!scopes.size || !authored.length && [...scopes.values()].some(scope => !scope.contextual)) return;
  const ranges = authored.length ? authored : anchoredEvidenceRanges(text, excerpt);
  if (ranges.length) return {...scopes.get(ranges[0][0])!, ranges};
}

export function rejectsImage(caption: string): boolean {
  const ownWords = cleanText(caption).replace(quotations, ' ').trim();
  return imageRejection.test(ownWords) || /^(?:this|that|it) (?:is|was) (?:false|wrong|untrue|misleading)[.!]?$/i.test(ownWords);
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

export function factualityRating(item: Post, fact: FactReview, pravda = false) {
  if (!fact.claims.length && !reviewedMaterial(item, fact).available) {
    return {label: 'Unassessed', verdict: 'unverifiable' as const};
  }
  return cardVerdict(fact, pravda);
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
  const zeroSupported = !fact.content_harm.findings.length && fact.claims.every(claim =>
    claim.verdict === 'opinion' || claim.verdict === 'satire' ||
    claim.verdict === 'supported' && citedSources(fact, claim.source_urls).length > 0);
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
      scoreLimit = research?.rebuttal?.framing || claimExplanation(fact.claims[index], research);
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
  const index = fact.claims.findIndex(claim => claim.verdict === 'unverifiable');
  if (index >= 0) {
    const claim = fact.claims[index];
    const research = fact.claim_research?.find(check => check.claim_index === index);
    return {...coverage, note: {kind: 'limitation', label: researchedVerdict(claim.verdict, research),
      text: `Reviewed assertion: “${cleanText(claim.claim).trim()}” ${claimExplanation(claim, research)}`,
      sources: citedSources(fact, claim.source_urls), claimIndices: [index]}};
  }
  if (fact.content_harm.findings.length) return {...coverage, scoreState: 'limited', note: {kind: 'limitation', label: 'Review coverage',
    text: 'The saved finding could not be tied to a passage or an assessed image in this item.', sources: []}};
  return {...coverage, note: {kind: 'context', label: imagesAssessed && !words ? 'Saved image description' : factVerdict(fact) === 'Unverifiable opinion' ? 'Unverifiable opinion' : 'What was reviewed',
    text: savedDescription(fact, imagesAssessed), sources: []}};
}
