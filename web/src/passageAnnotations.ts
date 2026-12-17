import { containsClaimNumbers, savedClaimQuote, screenshotClaimQuote } from './claimQuote';
import { claimRiskText, researchedVerdict, unsupportedRisk } from './claimResearch';
import { cleanText } from './text';
import { findingPassage, rejectsImage } from './reviewStatus';
import { factualityStrength, severityLevel, severityPalette, severityStrength } from './severity';
import type { ClaimResearch, ClaimRisk, FactReview, HarmComposition, HarmFinding, Level, ScreenshotTranscript } from './types';

export const highlightKinds = {
  violence: { label: 'Threats / violence', rgb: '198, 48, 76' },
  hate: { label: 'Hate / exclusion', rgb: '137, 68, 181' },
  harassment: { label: 'Harassment / targeting', rgb: '210, 98, 25' },
  privacy: { label: 'Privacy', rgb: '40, 119, 190' },
  misinfo: { label: 'Factual concerns', rgb: '184, 139, 12' },
  uncertain: { label: 'Factual evidence gap', rgb: '100, 116, 139' },
  other: { label: 'Other harm', rgb: '177, 66, 118' },
} as const;
export type HighlightKind = keyof typeof highlightKinds;
export interface PassageSignal { kind: HighlightKind; intensity: number; uncertain: boolean }
export interface Passage {
  start: number; end: number; text: string;
  claims: { index: number; claim: FactReview['claims'][number]; research?: ClaimResearch; context?: string; points?: number; risk?: ClaimRisk }[];
  findings: { index: number; finding: HarmFinding }[];
  signals: PassageSignal[];
}
const categoryKinds: Record<string, HighlightKind> = {
  direct_violence: 'violence', incitement: 'violence', credible_threat_language: 'violence', self_harm: 'violence',
  hate_slur: 'hate', coded_hate: 'hate', dog_whistle: 'hate', dehumanization: 'hate', scapegoating: 'hate', exclusionary_rhetoric: 'hate',
  harassment: 'harassment', extreme_hostility: 'harassment', harassment_campaign: 'harassment', conspiratorial_targeting: 'harassment',
  doxxing: 'privacy', misinformation: 'misinfo', disinformation: 'misinfo',
};
export const categoryName = (category: string) => category.replaceAll('_', ' ');
export const categoryKind = (category: string): HighlightKind => categoryKinds[category] || 'other';

function findingSignal(finding: HarmFinding, level: Level): PassageSignal {
  return {kind: categoryKind(finding.category), intensity: severityStrength[level], uncertain: finding.status === 'possible'};
}

export function imageEvidencePassages(fact?: FactReview | null, caption = ''): Passage[] {
  if (!fact?.content_harm.images_assessed || !fact.images_included || rejectsImage(caption)) return [];
  return fact.content_harm.findings.flatMap((finding, index) => {
    const text = cleanText(finding.excerpt).trim();
    return finding.evidence_from === 'image' && text ? [{
      start: 0, end: text.length, text, claims: [], findings: [{index, finding}],
      signals: [findingSignal(finding, fact.content_harm.level)],
    }] : [];
  });
}

function uniqueRange(text: string, excerpt: string): [number, number] | null {
  const value = excerpt.trim();
  if (!value) return null;
  const start = text.indexOf(value);
  if (start < 0 || text.indexOf(value, start + 1) >= 0) return null;
  const word = (s: string) => /[\p{L}\p{N}]/u.test(s);
  if (word(value[0]) && word(text[start - 1] || '') || word(value.at(-1)!) && word(text[start + value.length] || '')) return null;
  return [start, start + value.length];
}

/** Local presentation only. No new detection, score, or source lookup. */
export function annotatePassages(
  text: string, fact?: FactReview | null,
  composition?: Pick<HarmComposition, 'claim_risks' | 'contributions'> | null, screenshot?: ScreenshotTranscript,
): Passage[] {
  text = cleanText(text);
  const plain = (start: number, end: number): Passage => ({ start, end, text: text.slice(start, end), claims: [], findings: [], signals: [] });
  if (!fact) return [plain(0, text.length)];
  const pointsByClaim = new Map(composition?.contributions?.map(claim => [claim.claim_index, claim.base_points]));
  const passages: Passage[] = [];
  const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
  let cursor = 0;
  // Paragraph breaks stay outside the controls, even without sentence punctuation.
  for (const line of text.matchAll(/[^\r\n]+/g)) {
    // Protect URLs from sentence breaks without changing offsets in the original.
    const segmentable = line[0].replace(/https?:\/\/[^\s]+/g, url => url.replace(/[.!?](?=.)/g, '_'));
    for (const segment of sentences.segment(segmentable)) {
      const leading = segment.segment.length - segment.segment.trimStart().length;
      const start = line.index! + segment.index + leading;
      const end = line.index! + segment.index + segment.segment.trimEnd().length;
      if (end <= start) continue;
      if (start > cursor) passages.push(plain(cursor, start));
      passages.push(plain(start, end)); cursor = end;
    }
  }
  if (cursor < text.length) passages.push(plain(cursor, text.length));
  const intersects = (p: Passage, range: [number, number]) => p.text.trim() && p.start < range[1] && p.end > range[0];
  fact.claims.forEach((claim, index) => {
    if (fact.context_claim_indices?.includes(index)) return;
    const match = screenshot ? screenshotClaimQuote(claim.claim, fact.screenshot_transcripts || []) : undefined;
    const quote = screenshot ? (match?.transcript === screenshot ? match.quote : undefined) : savedClaimQuote(fact, index, text);
    const risk = claim.verdict === 'unverifiable' ? unsupportedRisk(composition, index) : undefined;
    const saved = {index, claim, risk, research: fact.claim_research?.find(check => check.claim_index === index),
      context: quote?.context, points: claim.verdict === 'unverifiable' ? risk?.points : pointsByClaim.get(index)};
    if (!screenshot) {
      const exact = findingPassage(text, claim.claim) ?? findingPassage(text, claim.claim.replace(/[.!?]$/, ''));
      if (exact) {
        const selected = passages.filter(p => exact.ranges.some(range => intersects(p, range)));
        if (!exact.contextual && containsClaimNumbers(claim.claim, selected.map(p => p.text).join(' '))) {
          selected.forEach(p => p.claims.push(saved));
        }
        return;
      }
      if (quote?.scope === 'passage' && findingPassage(text, quote.text)?.contextual) return;
    }
    const range = quote?.scope === 'passage' ? uniqueRange(text, quote.text) : null;
    if (range) passages.filter(p => intersects(p, range)).forEach(p => p.claims.push(saved));
  });
  fact.content_harm.findings.forEach((finding, index) => {
    const attribution = !screenshot && finding.evidence_from === 'text' ? findingPassage(text, finding.excerpt) : undefined;
    const ranges = attribution && !attribution.contextual ? attribution.ranges : [];
    passages.filter(p => ranges.some(range => intersects(p, range))).forEach(p => p.findings.push({ index, finding }));
  });
  for (const passage of passages) {
    const signals: PassageSignal[] = passage.findings.map(({finding}) => findingSignal(finding, fact.content_harm.level));
    for (const {claim, points} of passage.claims) {
      if (claim.verdict === 'disputed' || claim.verdict === 'mixed') {
        signals.push({kind: 'misinfo', intensity: factualityStrength(claim.verdict, points)!, uncertain: false});
      }
      if (claim.verdict === 'unverifiable') {
        signals.push({kind: 'uncertain', intensity: factualityStrength(claim.verdict, points) ?? 0, uncertain: true});
      }
    }
    for (const kind of Object.keys(highlightKinds) as HighlightKind[]) {
      const matches = signals.filter(s => s.kind === kind);
      if (matches.length) passage.signals.push({ kind, intensity: Math.max(...matches.map(s => s.intensity)), uncertain: matches.every(s => s.uncertain) });
    }
  }
  return passages;
}

export function primaryPassageSignal(signals: PassageSignal[]): PassageSignal | undefined {
  return signals.reduce<PassageSignal | undefined>((primary, signal) => {
    if (!primary || (primary.uncertain && !signal.uncertain)) return signal;
    if (primary.uncertain === signal.uncertain && signal.intensity > primary.intensity) return signal;
    return primary;
  }, undefined);
}

export function passageColor(signal: PassageSignal): string {
  const unscored = signal.kind === 'uncertain' && signal.intensity === 0;
  const rgb = unscored ? highlightKinds.uncertain.rgb : severityPalette[severityLevel(signal.intensity)].rgb;
  const strength = unscored ? severityStrength.none : signal.intensity;
  return `rgba(${rgb}, ${.65 + strength * .35})`;
}

export function passageLabel(passage: Passage): string {
  const labels = passage.findings.map(({finding}) => `${finding.status === 'possible' ? 'Possible ' : ''}${categoryName(finding.category)}`);
  passage.claims.forEach(({claim, research, risk}) => {
    if (claim.verdict === 'supported' || claim.verdict === 'satire') return;
    if (risk) {
      labels.push(claimRiskText(risk));
      return;
    }
    labels.push(claim.verdict === 'disputed' && !research ? 'Disputed claim' : researchedVerdict(claim.verdict, research));
  });
  return [...new Set(labels)].join(' · ');
}
