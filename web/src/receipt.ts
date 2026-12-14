import { christianJudgment, leadingChristianObservation, verdictLabels } from './ChristianAlignment';
import { screenshotAttribution } from './claimQuote';
import { completedReview, displayHarm, factBrief, factualityRating, reviewReading } from './reviewStatus';
import { scriptureExcerpt } from './scriptureExcerpts';
import { cleanText } from './text';
import { severityLabel, severityPalette } from './severity';
import { rankingCategoryNames, type Post, type Review } from './types';

const width = 880;
const padding = 40;
const contentWidth = width - padding * 2;
const sans = 'Inter, system-ui, sans-serif';
const serif = 'Georgia, "Times New Roman", serif';
const paper = '#100e17';
const panel = '#1e1729';
const ink = '#fbf7ff';
const muted = '#d1bddf';
const linkColor = '#e0c9ff';
const rule = '#493950';
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
const singleImageHeight = 1_500;
const continuationHeight = singleImageHeight - 155; // Space for OCR attribution and the numbered footer.

export interface ReceiptOptions {
  kind?: 'post' | 'comment';
  parent?: Post | null;
  rank?: number;
  ranking?: 'untruthful' | 'harmful' | 'commenters';
}
type Row = {line: string; font: string; color: string; x: number; y: number};
type Fill = {x: number; y: number; w: number; h: number; color: string};
type TranscriptCredit = {from: number; to: number; label: string; uncertain: boolean};

function lineWrap(context: CanvasRenderingContext2D, value: string, available: number, maxLines: number) {
  const lines: string[] = [];
  let line = '';
  function truncatedLines() {
    let last = lines[lines.length - 1];
    if (context.measureText(last + '…').width > available) {
      const lastSpace = last.lastIndexOf(' ');
      if (lastSpace > 0) last = last.slice(0, lastSpace);
      const letters = Array.from(graphemes.segment(last), ({segment}) => segment);
      while (letters.length && context.measureText(letters.join('') + '…').width > available) letters.pop();
      last = letters.join('');
    }
    lines[lines.length - 1] = last.endsWith('…') ? last : last + '…';
    return {lines, truncated: true};
  }
  for (const word of value.trim().split(/\s+/)) {
    const proposed = line ? `${line} ${word}` : word;
    if (context.measureText(proposed).width <= available) {
      line = proposed;
      continue;
    }
    if (line) {
      lines.push(line);
      line = '';
      if (lines.length === maxLines) return truncatedLines();
    }
    if (context.measureText(word).width <= available) {
      line = word;
      continue;
    }
    for (const {segment} of graphemes.segment(word)) {
      if (line && context.measureText(line + segment).width > available) {
        lines.push(line);
        line = '';
        if (lines.length === maxLines) return truncatedLines();
      }
      line += segment;
    }
  }
  if (line) lines.push(line);
  return {lines, truncated: false};
}

function originalLines(ctx: CanvasRenderingContext2D, text: string): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r\n|[\r\n\u2028\u2029]/u)) {
    let line = '';
    for (const [token] of paragraph.matchAll(/\S+|\s+/gu)) {
      if (ctx.measureText(line + token).width <= contentWidth) {
        line += token;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      if (ctx.measureText(token).width <= contentWidth) {
        line = token;
        continue;
      }
      for (const {segment} of graphemes.segment(token)) {
        if (line && ctx.measureText(line + segment).width > contentWidth) {
          lines.push(line);
          line = '';
        }
        line += segment;
      }
    }
    lines.push(line);
  }
  return lines;
}

function pageEnds(ctx: CanvasRenderingContext2D, rows: Row[], height: number, together: [number, number][]) {
  if (height <= singleImageHeight) return [height];
  const breaks: number[] = [];
  const groups = together.filter(([top, end]) => end - top <= continuationHeight);
  const boundaries = groups.flat();
  let bottom = 0;
  ctx.textBaseline = 'top';
  for (const row of rows) {
    ctx.font = row.font;
    const metrics = ctx.measureText(row.line);
    const top = Math.floor(Math.min(row.y, row.y - metrics.actualBoundingBoxAscent));
    if (top > bottom + 1) {
      breaks.push(top - 1, ...boundaries.filter(y => y >= bottom && y <= top));
    }
    bottom = Math.max(bottom, Math.ceil(row.y + metrics.actualBoundingBoxDescent));
  }
  const ends: number[] = [];
  let start = 0;
  let previous = 0;
  const candidates = [...breaks, height].sort((a, b) => a - b);
  for (const next of candidates) {
    if (groups.some(([top, end]) => next > top && next < end)) continue;
    if (next - start > continuationHeight && previous > start) {
      ends.push(previous);
      start = previous;
    }
    previous = next;
  }
  ends.push(height);
  return ends;
}

async function renderPages(ctx: CanvasRenderingContext2D, rows: Row[], fills: Fill[], height: number,
  together: [number, number][], credits: TranscriptCredit[], name: string, author: string) {
  const ordered = height > singleImageHeight ? [...rows].sort((a, b) => a.y - b.y) : rows;
  const ends = pageEnds(ctx, ordered, height, together);
  const multipart = ends.length > 1;
  const files: File[] = [];
  let start = 0;
  let rowIndex = 0;
  for (const [index, end] of ends.entries()) {
    const {canvas} = ctx;
    const continued = credits.find(credit => credit.from < start && credit.to > start);
    const inset = continued ? (continued.uncertain ? 90 : 60) : multipart ? 24 : 0;
    canvas.height = end - start + inset + (multipart ? 65 : 0);
    ctx.textBaseline = 'top';
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, width, canvas.height);
    if (continued) {
      ctx.font = `600 25px ${sans}`;
      ctx.fillStyle = linkColor;
      ctx.fillText(lineWrap(ctx, continued.label, contentWidth, 1).lines[0], padding, 15);
      if (continued.uncertain) {
        ctx.fillStyle = muted;
        ctx.fillText('Some text is uncertain', padding, 46);
      }
    }
    for (const fill of fills) {
      const top = Math.max(start, fill.y);
      const bottom = Math.min(end, fill.y + fill.h);
      if (top >= bottom) continue;
      ctx.fillStyle = fill.color;
      ctx.fillRect(fill.x, inset + top - start, fill.w, bottom - top);
    }
    while (rowIndex < ordered.length && ordered[rowIndex].y < end) {
      const row = ordered[rowIndex++];
      ctx.font = row.font;
      ctx.fillStyle = row.color;
      ctx.fillText(row.line, row.x, inset + row.y - start);
    }
    if (multipart) {
      ctx.font = `500 25px ${sans}`;
      ctx.fillStyle = muted;
      const count = `${index + 1} / ${ends.length}`;
      const countWidth = ctx.measureText(count).width;
      const credit = lineWrap(ctx, `TruthSorta · ${author}`, contentWidth - countWidth - 24, 1).lines[0];
      ctx.fillText(credit, padding, canvas.height - 45);
      ctx.fillText(count, width - padding - countWidth, canvas.height - 45);
    }
    const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('Image export failed.')), 'image/png'));
    const part = multipart ? `-${String(index + 1).padStart(String(ends.length).length, '0')}` : '';
    files.push(new File([png], `${name}${part}.png`, {type: 'image/png'}));
    start = end;
  }
  ctx.canvas.height = 1;
  return files;
}

// Store the already-compressed PNGs verbatim in a ZIP so one download saves every page.
async function zipImages(files: File[], name: string) {
  const local: BlobPart[] = [];
  const directory: ArrayBuffer[] = [];
  const crcTable = Uint32Array.from({length: 256}, (_, index) => {
    let crc = index;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    return crc;
  });
  let offset = 0;
  let directorySize = 0;
  for (const file of files) {
    const filename = new TextEncoder().encode(file.name);
    const bytes = new Uint8Array(await file.arrayBuffer());
    let crc = 0xffffffff;
    for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
    crc = (crc ^ 0xffffffff) >>> 0;
    const entry = new Uint8Array(30 + filename.length);
    const header = new DataView(entry.buffer);
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(12, 33, true); // 1980-01-01, the first valid ZIP date.
    header.setUint32(14, crc, true);
    header.setUint32(18, file.size, true);
    header.setUint32(22, file.size, true);
    header.setUint16(26, filename.length, true);
    entry.set(filename, 30);
    local.push(entry.buffer, file);

    const central = new Uint8Array(46 + filename.length);
    const record = new DataView(central.buffer);
    record.setUint32(0, 0x02014b50, true);
    record.setUint16(4, 20, true);
    central.set(entry.subarray(4, 30), 6);
    record.setUint32(42, offset, true);
    central.set(filename, 46);
    directory.push(central.buffer);
    directorySize += central.length;
    offset += entry.length + file.size;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new File([...local, ...directory, end.buffer], `${name}.zip`, {type: 'application/zip'});
}

export async function shareReceipt(post: Post, review: Review | null | undefined, source: string, options: ReceiptOptions = {}) {
  const saved = review && completedReview(review) ? review : undefined;
  const reading = saved ? reviewReading(post, saved) : undefined;
  const harm = reading ? displayHarm(saved, reading) : undefined;
  const fact = saved?.fact_check;
  const kind = options.kind || (options.parent ? 'comment' : 'post');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image export is unavailable.');
  const rows: Row[] = [];
  const fills: Fill[] = [];
  const together: [number, number][] = [];
  const credits: TranscriptCredit[] = [];
  const labelFont = `600 25px ${sans}`;
  const metaFont = `500 25px ${sans}`;
  const measure = (text: string, font: string) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  };
  const put = (line: string, font: string, color: string, x: number, y: number) => {
    rows.push({line, font, color, x, y});
  };
  const block = (text: string, font: string, color: string, x: number, y: number,
    available: number, maxLines: number, leading: number) => {
    ctx.font = font;
    const {lines} = lineWrap(ctx, text, available, maxLines);
    lines.forEach((line, index) => put(line, font, color, x, y + index * leading));
    return y + lines.length * leading;
  };

  const wordmarkFont = `700 43px ${sans}`;
  put('TruthSorta', wordmarkFont, ink, padding, 27);
  put('*', `700 35px ${sans}`, '#2dd0b3', padding + measure('TruthSorta', wordmarkFont) + 3, 24);

  const right = width - padding;
  const evidenceGap = saved?.harm_composition?.evidence_status === 'gaps';
  if (harm) {
    const harmLabel = reading?.scoreState === 'limited' ? 'Recorded harm' : 'Harm score';
    const score = `${harm.score}/100 · ${severityLabel[harm.level]}`;
    const scoreFont = `700 35px ${sans}`;
    const scoreX = right - measure(score, scoreFont);
    const meterX = scoreX - 12 - measure(harmLabel, labelFont);
    const severity = severityPalette[harm.level];
    put(harmLabel, labelFont, ink, meterX, 36);
    put(score, scoreFont, severity.darkInk, scoreX, 27);
    const segmentWidth = (right - meterX - 19 * 3) / 20;
    for (let i = 0; i < 20; i++) {
      fills.push({x: meterX + i * (segmentWidth + 3), y: 74, w: segmentWidth, h: 6,
        color: i < Math.ceil(harm.score / 5) ? `rgb(${severity.rgb})` : rule});
    }
  }
  let y = 88;
  if (fact) {
    const rating = factualityRating(post, fact, options.ranking === 'untruthful');
    const label = `Factuality: ${rating.label}`;
    put(label, metaFont, ink, right - measure(label, metaFont), y);
    y += 32;
  }
  if (reading && reading.scoreState !== 'assessed') {
    y = block('Limited assessment', metaFont, muted, padding, y, contentWidth, 1, 34) + 2;
  } else if (evidenceGap) {
    y = block('Some claims remain unresolved.', metaFont, muted, padding, y, contentWidth, 1, 34) + 2;
  }
  fills.push({x: padding, y, w: contentWidth, h: 2, color: rule});
  y += 14;

  if (options.rank !== undefined) {
    const category = options.ranking ? ` · ${rankingCategoryNames[options.ranking]}` : '';
    y = block(`Hall of Claims${category} · #${options.rank}`, labelFont, linkColor, padding, y, contentWidth, 1, 34) + 4;
  }
  const handle = post.account.acct || post.account.username;
  const author = handle ? `@${handle}` : post.account.display_name || 'Unknown author';
  const posted = new Date(post.created_at || '');
  const date = Number.isFinite(+posted) ? posted.toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: 'UTC' }) : '';
  const original = cleanText(post.content_text);
  const attachment = post.media_attachments?.[0];
  const media = attachment?.type === 'video' ? 'Video attachment. ' : attachment ? 'Media attachment. ' : '';
  const transcripts = !original.trim() && attachment ? fact?.screenshot_transcripts?.filter(item => cleanText(item.text).trim()) : undefined;
  const originalLabel = kind === 'comment' ? 'Original comment' : 'Original post';
  put(originalLabel, labelFont, ink, padding, y);
  const handleX = padding + measure(originalLabel, labelFont) + 18;
  const dateX = right - measure(date, metaFont);
  const inlineAuthor = measure(author, metaFont) <= dateX - handleX - (date ? 18 : 0);
  if (inlineAuthor) put(author, metaFont, muted, handleX, y + 2);
  if (date) put(date, metaFont, muted, dateX, y + 2);
  y += 35;
  if (!inlineAuthor) y = block(author, metaFont, muted, padding, y, contentWidth, Infinity, 31) + 5;
  const parentHandle = options.parent?.account.acct || options.parent?.account.username;
  if (kind === 'comment' && parentHandle) y = block(`In reply to @${parentHandle}`, metaFont, muted, padding, y, contentWidth, Infinity, 31) + 5;
  const bodies = transcripts?.length ? transcripts.map(transcript => ({text: cleanText(transcript.text), transcript}))
    : [{text: original.trim() ? original : `${media}See the original ${kind}.`, transcript: undefined}];
  let finalLine = y;
  for (const [index, {text, transcript}] of bodies.entries()) {
    const groupStart = index === 0 ? 0 : y;
    const attribution = transcript && screenshotAttribution(transcript);
    if (attribution) {
      y = block(attribution, labelFont, linkColor, padding, y + 5, contentWidth, Infinity, 31);
      if (transcript.uncertain) y = block('Some text is uncertain', metaFont, muted, padding, y, contentWidth, 1, 31);
      y += 7;
    }
    const quoteSize = text.length > 200 ? 34 : 38;
    const quoteFont = `400 ${quoteSize}px ${sans}`;
    ctx.font = quoteFont;
    const lines = originalLines(ctx, text);
    const leading = quoteSize + 8;
    const bodyTop = y;
    together.push([groupStart, y + Math.min(2, lines.length) * leading]);
    for (const line of lines) {
      finalLine = y;
      put(line, quoteFont, ink, padding, y);
      y += leading;
    }
    if (transcript && attribution) credits.push({from: bodyTop, to: y, label: attribution, uncertain: transcript.uncertain});
    if (index + 1 < bodies.length) y += 12;
  }
  const originalUrl = source.replace(/^https?:\/\//i, '').replace(/[?#].*$/, '');
  y = block(originalUrl, metaFont, linkColor, padding, y + 4, contentWidth, Infinity, 29) + 12;
  together.push([finalLine, y]);

  const notesStart = y;
  if (fact) {
    const finding = factBrief(fact, saved).shown[0];
    const briefTop = y;
    const inset = padding + 20;
    const briefWidth = right - inset - 15;
    const note = reading?.note;
    put(finding ? 'The Actual Truth' : note?.label || 'In brief', labelFont, linkColor, inset, y + 11);
    y = block(finding?.report || note?.text || fact.summary, `600 30px ${sans}`, ink, inset, y + 44, briefWidth, 4, 36);
    const source = finding?.links[0] || (note?.sources[0] && [note.sources[0].url, note.sources[0].title]);
    if (source) {
      const [href, title] = source;
      const sourceX = inset + measure('Source', metaFont) + 13;
      const available = briefWidth - (sourceX - inset);
      ctx.font = metaFont;
      const sourceText = lineWrap(ctx, title, available, 2).truncated ? new URL(href).hostname : title;
      y += 4;
      put('Source', metaFont, muted, inset, y);
      y = block(sourceText, metaFont, linkColor, sourceX, y, available, 2, 31);
    }
    y += 12;
    fills.push({x: padding, y: briefTop, w: contentWidth, h: y - briefTop, color: panel});
    fills.push({x: padding, y: briefTop, w: 5, h: y - briefTop, color: '#9f84c0'});
  }

  const teaching = saved?.christlike;
  const signal = teaching && leadingChristianObservation(teaching.signals);
  if (teaching && signal) {
    const judgment = christianJudgment(teaching.verdict, saved?.content_harm?.level ?? fact?.content_harm.level);
    const verse = scriptureExcerpt(signal.scripture.reference);
    const verdict = judgment ? `${judgment.latin} · ${judgment.label}` : verdictLabels[teaching.verdict];
    y += 14;
    put('White Jesus says', labelFont, ink, padding, y);
    put(verdict, metaFont, muted, right - measure(verdict, metaFont), y + 2);
    y = block(signal.behavior, `600 26px ${sans}`, ink, padding, y + 34, contentWidth, 2, 30);
    const wording = verse ? `“${verse.quote}”` : signal.scripture.teaching;
    y = block(wording, `400 28px ${verse ? serif : sans}`, ink, padding, y + 3, contentWidth, verse ? Infinity : 3, 33);
    y = block(verse ? `${verse.label} (WEB)` : signal.scripture.reference, metaFont, linkColor, padding, y + 2, contentWidth, 2, 28);
    if (signal.application && signal.application !== signal.behavior) {
      y = block(cleanText(signal.application), metaFont, muted, padding, y + 4, contentWidth, 3, 29);
    }
  }
  const host = window.location.hostname;
  const reviewHost = host.endsWith('.trycloudflare.com') ? host : 'truthsorta.com';
  const archiveID = kind === 'comment' ? options.parent?.id : post.id;
  const reviewUrl = archiveID ? `${reviewHost}/#post-${archiveID}` : options.rank ? `${reviewHost}/#hall-of-claims` : undefined;
  if (reviewUrl && saved) {
    y += 14;
    fills.push({x: padding, y, w: contentWidth, h: 2, color: rule});
    y += 12;
    const footerLabel = !archiveID ? 'Hall of Claims' : kind === 'comment' ? 'Parent post and replies' : 'Review and sources';
    put(footerLabel, labelFont, ink, padding, y);
    const urlWidth = measure(reviewUrl, metaFont);
    if (measure(footerLabel, labelFont) + 20 + urlWidth <= contentWidth) {
      put(reviewUrl, metaFont, linkColor, right - urlWidth, y + 2);
      y += 31;
    } else {
      y = block(reviewUrl, metaFont, linkColor, padding, y + 34, contentWidth, Infinity, 29);
    }
  }

  const name = `truthsorta-${post.id}`;
  together.push([notesStart, y + 26]);
  const files = await renderPages(ctx, rows, fills, y + 26, together, credits, name, author);
  try {
    if (navigator.canShare?.({files}) && navigator.share) {
      await navigator.share({files, title: 'TruthSorta receipt'});
      return;
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
  }
  const file = files.length === 1 ? files[0] : await zipImages(files, name);
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
