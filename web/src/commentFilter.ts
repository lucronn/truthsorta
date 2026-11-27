import policy from '../../app/comment_policy.json';
import type { Post, ReviewEntry } from './types';

export function routineReply(item: Post): boolean {
  if (item.media_attachments?.length) return false;
  let value = item.content_text.normalize('NFKC').toLowerCase().trim();
  for (const decoration of [...policy.decoration].sort((a, b) => b.length - a.length)) value = value.replaceAll(decoration, ' ');
  for (const punctuation of policy.punctuation) value = value.replaceAll(punctuation, ' ');
  value = value.replace(/\s+/g, ' ').trim();
  return !value || policy.phrases.includes(value);
}

export function showsHarm(entry?: ReviewEntry): boolean {
  return entry?.result?.disposition === 'show' && !!entry.result.fact_check && (entry.result.harm?.score ?? 0) > 0;
}
