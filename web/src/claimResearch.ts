import type { ClaimResearch, Verdict } from './types';

export function researchedVerdict(verdict: Verdict, research?: ClaimResearch): string | undefined {
  if (verdict === 'disputed' && research?.status === 'concluded') return 'Contradicted by sources';
  if (verdict !== 'unverifiable') return;
  if (research?.status === 'inconclusive') return 'Evidence inconclusive';
  if (research?.status === 'incomplete') return 'Research incomplete';
}

export function researchNote(research: ClaimResearch): string {
  const result = research.status === 'incomplete' ? 'The follow-up check could not be completed.' :
    research.status === 'inconclusive' ? 'The available sources did not settle the claim.' :
      'Follow-up sources established the verdict.';
  const count = research.sources_reviewed;
  return `${result} Search: “${research.query}”.${count ? ` ${count} source${count === 1 ? '' : 's'} assessed in the follow-up.` : ''}`;
}
