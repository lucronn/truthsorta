import { reviewInput, safeUrl } from './api';
import type { Post } from './types';

// Saved transcript indices address the deduplicated HTTPS images sent to the reviewer.
// Videos, unavailable images and repeated attachment URLs still have their own place in the post.
export function numberedImages(item: Post) {
  const reviewed = reviewInput(item).image_urls;
  const images = item.media_attachments.filter(media => media.type === 'image');
  return reviewed.map(url => images.findIndex(media => safeUrl(media.url || media.preview_url) === url) + 1);
}
