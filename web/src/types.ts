export type Level = 'none' | 'low' | 'medium' | 'high' | 'critical';
export type Verdict = 'supported' | 'disputed' | 'mixed' | 'unverifiable' | 'opinion' | 'satire';
export type ReviewVerdict = Verdict | 'no_verifiable_claim';
export interface Account { id?: string; acct?: string; username?: string; display_name?: string; verified?: boolean; avatar?: string; header?: string }
export interface Media { id?: string; type?: string; url?: string; preview_url?: string; description?: string }
export interface Harm { level: Level; score: number; ordinal: number; categories: string[]; rationale: string; engine: 'agent' | 'heuristic'; model?: string; cached: boolean; fallback_reason?: string }
export interface RelatedComment { id: string; author: string; text: string }
export interface Post { id: string; content_text: string; created_at?: string; url?: string; account: Account; media_attachments: Media[]; replies_count?: number; favourites_count?: number; reblogs_count?: number; harm?: Harm; related_comments?: RelatedComment[] }
export interface Feed { posts: Post[]; next_cursor: string | null; account: string; stale?: boolean }
export interface Coverage { complete: boolean; pages_fetched: number; stop_reason: string; error_code: string | null }
export interface Thread { post_id: string; comments: Post[]; comments_total: number; comments_fetched: number; comments_returned: number; comments_skipped: number; comments_coverage: Coverage }
export interface Source { url: string; title: string }
export interface HarmFinding { category: string; status: 'identified' | 'possible'; evidence_from: 'text' | 'image'; excerpt: string; target: string | null; explanation: string; confidence: 'low' | 'medium' | 'high'; source_urls: string[]; claim_indices: number[]; intent_evidence: string | null; campaign_scope: 'mobilization_call' | 'observed_repetition' | 'documented_campaign' | null }
export interface DetailedHarm { score: number; level: Level; categories: string[]; rationale: string; findings: HarmFinding[]; limitations: string[]; images_assessed: boolean }
export interface ContextFinding { publisher: string; verb: 'reported' | 'ruled' | 'documented'; fact: string; topic: string; source_url: string; title: string }
export interface ContextRebuttal { status: 'disputed_context' | 'baseline_documented' | 'unverifiable_baseline'; framing: string; baseline: ContextFinding | null; counter_context: ContextFinding[] }
export interface ClaimScope { claim_index: number; metric: string | null; group: string | null; timeframe: string | null; premise: string; baseline_query: string | null; counter_query: string | null }
export interface ClaimResearch { claim_index: number; query: string; status: 'concluded' | 'inconclusive' | 'incomplete'; sources_reviewed: number; scope?: ClaimScope | null; rebuttal?: ContextRebuttal | null }
export interface ScreenshotTranscript { image_index: number; speaker: string | null; text: string; uncertain: boolean }
export interface FactReview { context_claim_indices?: number[]; screenshot_transcripts?: ScreenshotTranscript[]; claim_research?: ClaimResearch[]; summary: string; verdict: ReviewVerdict; explanation: string; claims: { claim: string; verdict: Verdict; explanation: string; source_urls: string[] }[]; sources: Source[]; checked_at: string; cached: boolean; model: string; sources_checked: boolean; verification_method: string; images_included: number; content_harm: DetailedHarm; provider?: string | null; fact_check_status?: 'checked' | 'no_verifiable_claim' | 'insufficient_evidence' | null; evidence_quotes?: { claim_index: number; source_url: string; quote: string }[]; evidence_audit?: {url: string; retrieved_at: string; content_sha256: string; kind: 'page' | 'human_fact_check'}[] }
export interface SpeakerContext { role: 'us_president' | 'ordinary_or_unknown'; basis: string; role_source: string | null; potential_reach: string; uplift: number }
export interface FactualityFactors { verdict_points: number; materiality: 'incidental' | 'ordinary' | 'public'; stakes_points: number; evidence_points: number; linked_harm_points: number }
export interface ClaimContribution { claim_index: number; verdict: 'disputed' | 'mixed' | 'unverifiable'; base_points: number; weight: number; weighted_points: number; factors?: FactualityFactors | null }
export interface ClaimRisk { claim_index: number; points: number; editorial_label: 'lie' | 'unsupported' }
export interface HarmComposition { claim_risks?: ClaimRisk[]; policy_version: string; status: 'complete' | 'unavailable'; content_score: number; factuality_risk: number; factuality_adjustment: number; authority_risk?: number; authority_adjustment?: number; speaker?: SpeakerContext; contributions?: ClaimContribution[]; uncertain_claim_indices?: number[]; evidence_status?: 'complete' | 'gaps' | 'unavailable'; evidence_note?: string; severity_ceiling?: number; ceiling_applied?: boolean; graded_at?: string | null; combined_score: number; basis: 'disputed' | 'mixed' | 'unverifiable' | 'no_adjustment' | 'unavailable'; claim_indices: number[]; explanation: string; cached: boolean }
export interface ChristianObservation {
  trait: 'compassion' | 'humility' | 'mercy' | 'care_for_vulnerable' | 'truthful_speech';
  behavior: string;
  direction: 'supports' | 'clashes';
  excerpt: string;
  source: 'text' | 'image' | 'reviewed_claim';
  scripture: { reference: string; url: string; teaching: string };
  application: string;
  fact_source_url?: string | null;
  conduct?: string | null;
  primary?: boolean;
}
export interface ChristianAlignmentAssessment {
  verdict: 'aligns' | 'in_tension' | 'mixed' | 'unclear';
  signals: ChristianObservation[];
  rubric_version: string;
  evidence_note?: string | null;
}
export interface Review { has_scored_evidence?: boolean; has_post_claim?: boolean | null; highlight_recheck_required?: boolean; christlike?: ChristianAlignmentAssessment | null; harm: Harm | null; content_harm: Harm | null; harm_composition: HarmComposition | null; fact_check: FactReview | null; error_code: string | null; retry_after_seconds?: number | null; harm_scope: 'text' | 'text_and_images'; disposition: 'show' | 'hide' | 'skipped' | 'unavailable'; disposition_reason: string; rubric_version: string }
export interface ReviewInput { item_id?: string; post_id?: string; text: string; context: string; image_urls: string[]; item_type: 'post' | 'comment'; media_present: boolean; related_comments: RelatedComment[]; use_cache?: boolean; regrade_only?: boolean }
export interface ReviewEntry { operation?: 'review' | 'refresh' | 'regrade'; status: 'queued' | 'checking' | 'done' | 'error'; result?: Review; error?: string; phase?: string; retryAfter?: number }
export interface CommenterPattern { kind: 'claim_driven' | 'lower_harm_replies' | 'targeted_abuse' | 'recurring_harm'; count: number }
export interface RankingEntry { rank: number; item: Post; parent: Post | null; review: Review; factuality_points: number; disputed_claims: number; mixed_claims: number; unverified_claims: number; harmful_comments: number; avatar_available: boolean; commenter_pattern?: CommenterPattern | null }
export interface RankedCommenters { items: RankingEntry[]; next_cursor: string | null }
export interface Rankings {
  untruthful_posts: RankingEntry[];
  harmful_posts: RankingEntry[];
  commenters: RankingEntry[];
  commenters_next_cursor?: string | null;
  coverage: { posts_observed: number; posts_reviewed: number; comments_observed: number; comments_reviewed: number; excluded_reviews: number; harmful_commenters: number; oldest_post: string | null; newest_post: string | null };
  generated_at: string;
  scope: string;
  methodology: { untruthful: string; harmful: string; commenters: string };
}
export interface RankingContext {
  entry: RankingEntry;
  category: keyof Rankings['methodology'];
  tags?: string[];
  tieBreak?: 'harm' | 'factuality' | 'id';
}
export const rankingCategoryNames: Record<RankingContext['category'], string> = {
  untruthful: 'Pravda', harmful: 'Harmful posts', commenters: 'Commenters',
};

export interface ArchiveCallback { post_id: string; posted_at: string; relation: 'repeated_claim' | 'opposing_verdicts' | 'opposing_assertions' | 'related_claim'; claim_excerpt?: string | null }
export interface ExamplePost { posted_at: string; excerpt: string; reviewed: boolean }
export interface ClaimExample { claim: string; claim_index: number; points: number | null }
export interface PatternCount { label: string; count: number; post_count?: number | null; example_ids?: string[] }
export interface RecapWeek {
  starts_on: string;
  observed: number;
  reviewed: number;
  scored?: number;
  average_harm: number | null;
  themes: PatternCount[];
  uppercase_words: PatternCount[];
  samples?: Record<string, string[]>;
  stats?: ArchiveStats;
}
export interface WordUsage { text_posts: number; terms: PatternCount[]; by_posts?: PatternCount[]; example_ids?: string[] }
export interface ArchiveStats {
  observed_posts: number;
  reviewed_posts: number;
  scored_posts: number;
  average_harm?: number | null;
  high_harm_posts?: number;
  median_harm: number | null;
  harm_levels: Record<Level, number>;
  posts_with_claims: number;
  posts_with_disputed_claims: number;
  posts_with_flagged_claims?: number;
  posts_with_unsupported_claims?: number;
  editorial_lie_claims?: number;
  scored_unsupported_claims?: number;
  claim_examples?: Record<string, Record<string, ClaimExample>>;
  claim_verdicts: Record<'supported' | 'mixed' | 'disputed' | 'unverifiable', number>;
  oldest_post: string | null;
  newest_post: string | null;
  samples?: Record<string, string[]>;
}
export interface EditorialSnapshot { weeks: RecapWeek[]; callbacks: Record<string, ArchiveCallback>; word_usage?: WordUsage | null; archive_stats?: ArchiveStats | null; examples?: Record<string, ExamplePost> }
export interface ArchivedPost { item: Post; review: Review }
export interface CommenterProfile {
  account: Account;
  total: number;
  items: (ArchivedPost & {parent: Post})[];
  next_cursor: string | null;
}

export type ArchiveFilter = 'claims' | 'reviewed' | 'high_harm';
export interface ArchivedFeed { items: ArchivedPost[]; next_cursor: string | null }

export const ratingLevels = ['none', 'low', 'moderate', 'high'] as const;
export type CommunityLevel = typeof ratingLevels[number];
export interface CommunityRatingSummary { counts: Record<CommunityLevel, number>; total: number; your_rating: CommunityLevel | null }
