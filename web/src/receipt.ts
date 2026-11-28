import { verdictLabels } from './ChristianAlignment';
import type { Post, Review } from './types';

const colors = { none: '#387863', low: '#387863', medium: '#996014', high: '#ac3a48', critical: '#8c2141' };
const width = 880;
const padding = 56;

function lineWrap(context: CanvasRenderingContext2D, value: string, maxLines: number): string[] {
  const lines: string[] = [];
  const available = width - 2 * padding;
  let line = '';
  let shortened = false;
  for (const word of value.trim().split(/\s+/)) {
    const proposed = line ? line + ' ' + word : word;
    if (context.measureText(proposed).width <= available) {
      line = proposed;
      continue;
    }
    if (line) {
      lines.push(line);
      line = '';
    }
    if (lines.length === maxLines) {
      shortened = true;
      break;
    }
    for (const character of word) {
      if (context.measureText(line + character).width > available) {
        lines.push(line);
        line = '';
        if (lines.length === maxLines) {
          shortened = true;
          break;
        }
      }
      line += character;
    }
    if (shortened) break;
  }
  if (line) lines.push(line);
  if (shortened) {
    let last = lines[maxLines - 1];
    while (context.measureText(last + '…').width > available) last = last.slice(0, -1);
    lines[maxLines - 1] = last + '…';
  }
  return lines;
}

export async function shareReceipt(post: Post, review: Review, source: string) {
  const harm = review.harm;
  const fact = review.fact_check;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 1140;
  const ctx = canvas.getContext('2d');
  if (!harm || !fact || !ctx) throw new Error('A completed review is needed.');
  const ink = '#251936';
  const muted = '#5d4d69';
  const purple = '#623ea0';
  ctx.fillStyle = '#fcf9ff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = purple;
  ctx.fillRect(0, 0, canvas.width, 10);
  ctx.textBaseline = 'top';
  let y = 42;
  function section(text: string, size: number, color: string, maxLines: number, weight = 400) {
    ctx!.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx!.fillStyle = color;
    for (const line of lineWrap(ctx!, text, maxLines)) {
      ctx!.fillText(line, padding, y);
      y += Math.round(size * 1.32);
    }
  }
  section('TruthSorta', 49, purple, 1, 700);
  const handle = post.account.acct || post.account.username || 'realDonaldTrump';
  const posted = new Date(post.created_at || '');
  const date = Number.isFinite(+posted) ? posted.toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' }) : '';
  section(`@${handle}${date ? ' · ' + date : ''}`, 22, muted, 1, 600);
  y += 24;
  section(post.content_text.trim() ? 'ORIGINAL POST EXCERPT' : 'ORIGINAL POST', 17, purple, 1, 700);
  const attachment = post.media_attachments?.[0];
  section(post.content_text.trim() || (attachment?.type === 'video' ? 'Video attachment. See the original post.' : 'Media attachment. See the original post.'), 27, ink, 6, 500);
  y += 25;
  const evidenceGap = review.harm_composition?.evidence_status === 'gaps';
  const harmLabel = evidenceGap && harm.score === 0 ? 'Content harm' : 'Harm score';
  section(`${harmLabel}  ${harm.score}/100`, 33, colors[harm.level], 1, 700);
  const segmentWidth = (width - 2 * padding - 19 * 5) / 20;
  for (let i = 0; i < 20; i++) {
    ctx.fillStyle = i < Math.ceil(harm.score / 5) ? colors[harm.level] : '#e5ddea';
    ctx.fillRect(padding + i * (segmentWidth + 5), y + 4, segmentWidth, 13);
  }
  y += 37;
  if (evidenceGap) {
    section('The saved check has unresolved factual claims.', 19, muted, 1);
    y += 13;
  }
  section('IN BRIEF', 17, purple, 1, 700);
  section(fact.summary, 25, ink, 5, 500);
  y += 25;
  const teaching = review.christlike;
  const signal = teaching?.signals[0];
  section('CHRISTIAN TEACHING', 17, purple, 1, 700);
  section(teaching ? `${verdictLabels[teaching.verdict]}${signal ? ' · ' + signal.scripture.reference : ''}` : 'No saved comparison', 23, ink, 1, 600);
  if (signal) section(signal.application, 23, muted, 4);
  y += 18;
  section(source.replace(/^https?:\/\//i, ''), 19, purple, 2, 600);
  section(`Review and sources · truthsorta.com/#post-${post.id}`, 17, muted, 1);

  // Crop the unused bottom space for short posts without shrinking their type.
  const output = document.createElement('canvas');
  output.width = width;
  output.height = Math.min(canvas.height, y + 37);
  output.getContext('2d')?.drawImage(canvas, 0, 0);
  const png = await new Promise<Blob>((resolve, reject) =>
    output.toBlob(blob => blob ? resolve(blob) : reject(new Error('Image export failed.')), 'image/png'),
  );
  const file = new File([png], `truthsorta-${post.id}.png`, { type: 'image/png' });
  if (navigator.canShare?.({files: [file]}) && navigator.share) {
    try {
      await navigator.share({files: [file], title: 'TruthSorta receipt'});
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
