import type { Harm, Review, FactReview } from './types';

export function completedReview(review?: Review): review is Review & {harm: Harm; fact_check: FactReview} {
  if (!review?.harm || !Number.isFinite(review.harm.score) || !review.fact_check || review.error_code) return false;
  const fact = review.fact_check;
  if (!fact.claims.length && fact.fact_check_status === 'insufficient_evidence') return false;
  const inconclusive = new Set(fact.claim_research?.filter(check => check.status === 'inconclusive').map(check => check.claim_index));
  return fact.claims.every((claim, index) => claim.verdict !== 'unverifiable' || inconclusive.has(index));
}
