import policy from '../../app/comment_policy.json';
import type { Post, ReviewEntry } from './types';
import { cleanText } from './text';
import { completedReview, displayHarm, reviewReading } from './reviewStatus';

export function routineReply(item: Post): boolean {
  if (item.media_attachments?.length) return false;
  let value = cleanText(item.content_text).normalize('NFKC').toLowerCase().trim();
  for (const decoration of [...policy.decoration].sort((a, b) => b.length - a.length)) value = value.replaceAll(decoration, ' ');
  for (const punctuation of policy.punctuation) value = value.replaceAll(punctuation, ' ');
  value = value.replace(/\s+/g, ' ').trim();
  return !value || policy.phrases.includes(value);
}

export function reviewedCommentHarm(item: Post, entry?: ReviewEntry) {
  const review = entry?.result;
  if (!completedReview(review) || review.disposition !== 'show' || review.harm.score <= 0) return;
  return displayHarm(review, reviewReading(item, review));
}
