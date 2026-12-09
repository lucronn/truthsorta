import { request } from './api';

export interface AnalysisEvidence {
  origin: 'post' | 'comment' | 'screenshot' | 'reviewed_claim' | 'source';
  quote: string;
  speaker: string | null;
  image_index: number | null;
  claim_index: number | null;
  source_url: string | null;
  uncertain: boolean;
}

export interface AnalysisFinding {
  section: 'review_gaps' | 'rhetoric_and_harm' | 'counterreadings';
  topic: 'speaker_attribution' | 'claim_coverage' | 'source_scope' | 'rhetorical_target' | 'direct_threat' | 'indirect_threat' | 'coded_language' | 'counterevidence' | 'other';
  status: 'supported' | 'possible';
  attribution: 'item_author' | 'quoted_speaker' | 'review' | 'unclear';
  title: string;
  explanation: string;
  alternative_reading: string;
  evidence: AnalysisEvidence[];
  lesson_ids: string[];
}

export interface SecondAnalysisReport {
  policy: string;
  model: string;
  checked_at: string;
  findings: AnalysisFinding[];
  limitations: string[];
  lesson_ids: string[];
  reviewer_checks: {id: string; instruction: string}[];
}

export interface AnalysisResponse {
  status: 'ready' | 'available' | 'processing';
  report: SecondAnalysisReport | null;
  applied_checks: string[];
  error_code?: string | null;
  retry_after_seconds?: number | null;
}

export function secondAnalysisPath(postID: string, commentID?: string) {
  const post = `/editorial/posts/${encodeURIComponent(postID)}`;
  const item = commentID ? `${post}/comments/${encodeURIComponent(commentID)}` : post;
  return `${item}/second-analysis`;
}

// A reader can reopen the dialog while a lookup or submission is still in flight.
const inFlight = new Map<string, Promise<AnalysisResponse>>();

export function fetchSecondAnalysis(path: string, method: 'GET' | 'POST' = 'GET') {
  const key = method + ' ' + path;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const response = request<AnalysisResponse>(path, method === 'POST' ? {} : undefined)
    .finally(() => inFlight.delete(key));
  inFlight.set(key, response);
  return response;
}
