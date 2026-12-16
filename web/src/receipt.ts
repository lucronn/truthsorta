import { bibleHeading, cardTeaching } from './ChristianAlignment';
import { screenshotAttribution } from './claimQuote';
import { publicExplanation, reportedScope, reportSentences } from './claimResearch';
import { showImageTranscripts } from './readerFeatures';
import { reviewHash } from './readerLinks';
import { numberedImages } from './reviewImages';
import { completedReview, displayHarm, factBrief, factualityRating, reviewReading } from './reviewStatus';
import { cleanText, safeUrl } from './text';
import { severityLabel, severityPalette } from './severity';
import { rankingCategoryNames, type Post, type Review, type Source } from './types';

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
const judgementInk: Record<string, string> = {HELL: severityPalette.high.darkInk, REBUKE: severityPalette.low.darkInk, MIXED: '#a5adff', AMEN: '#80d6aa'};
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
const singleImageHeight = 1_500;

export interface ReceiptOptions {
  kind?: 'post' | 'comment';
  parent?: Post | null;
  rank?: number;
  ranking?: 'untruthful' | 'harmful' | 'commenters';
  factualityPoints?: number;
}
type Row = {line: string; font: string; color: string; x: number; y: number};
type Fill = {x: number; y: number; w: number; h: number; color: string};
type TranscriptCredit = {from: number; to: number; label: string; uncertain: boolean};
type PageContext = { verdict: string; correction: string; limitation: string; source?: Source; rank: string; url?: string;
  evidenceStart: number; evidenceEnd: number };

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

function pageEnds(ctx: CanvasRenderingContext2D, rows: Row[], height: number, together: [number, number][], continuationHeight: number) {
  if (height <= continuationHeight) return [height];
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
  together: [number, number][], credits: TranscriptCredit[], name: string, author: string, context: PageContext) {
  const font = `500 23px ${sans}`;
  ctx.font = font;
  const wrap = (value: string) => value ? lineWrap(ctx, value, contentWidth, Infinity).lines : [];
  const identity = wrap([context.rank, context.verdict].filter(Boolean).join(' · '));
  const evidence = [...wrap(context.correction), ...wrap(context.limitation),
    ...wrap(context.source ? `Source · ${context.source.title} (${new URL(context.source.url).hostname.replace(/^www\./, '')})` : '')];
  const footer = context.url ? ['Review and sources', ...wrap(context.url)] : [];
  const footerHeight = footer.length ? 36 + footer.length * 29 : 0;
  const continuedHeight = credits.reduce((max, credit) => Math.max(max, wrap(credit.label).length * 29 + (credit.uncertain ? 30 : 0) + 12), 0);
  const ordered = [...rows].sort((a, b) => a.y - b.y);
  const carryHeight = 38 + (identity.length + evidence.length) * 29 + continuedHeight;
  const ends = height + footerHeight <= singleImageHeight ? [height]
    : pageEnds(ctx, ordered, height, together, singleImageHeight - carryHeight - footerHeight - 58);
  const multipart = ends.length > 1;
  const files: File[] = [];
  let start = 0;
  let rowIndex = 0;
  for (const [index, end] of ends.entries()) {
    const {canvas} = ctx;
    const continued = credits.find(credit => credit.from < start && credit.to > start);
    ctx.font = font;
    const hasEvidence = context.evidenceStart >= start && context.evidenceEnd <= end;
    const carry = multipart ? [...(start > 0 ? identity : []), ...(!hasEvidence ? evidence : [])] : [];
    const transcript = continued ? [...wrap(continued.label), ...(continued.uncertain ? ['Some text is uncertain'] : [])] : [];
    const inset = multipart ? 24 + (carry.length + transcript.length) * 29 + (carry.length ? 12 : 0) : 0;
    canvas.height = end - start + inset + footerHeight + (multipart ? 58 : 0);
    ctx.textBaseline = 'top';
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, width, canvas.height);
    ctx.font = font;
    ctx.fillStyle = ink;
    carry.forEach((line, i) => ctx.fillText(line, padding, 12 + i * 29));
    ctx.fillStyle = linkColor;
    transcript.forEach((line, i) => ctx.fillText(line, padding, 12 + (carry.length + i) * 29));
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
    if (footer.length) {
      const top = inset + end - start;
      ctx.fillStyle = rule;
      ctx.fillRect(padding, top, contentWidth, 2);
      ctx.font = font;
      ctx.fillStyle = linkColor;
      footer.forEach((line, i) => ctx.fillText(line, padding, top + 14 + i * 29));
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
    const harmLabel = reading?.scoreState === 'limited' && !saved?.harm_composition?.claim_risks?.length ? 'Recorded harm' : 'Harm score';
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
  let ratingLabel = '';
  if (fact) {
    const rating = factualityRating(post, fact, options.ranking === 'untruthful', saved);
    const label = options.ranking === 'untruthful' && rating.label === 'Sorta true' ? 'Mixed evidence'
      : rating.label === 'no' ? 'Disputed' : rating.label;
    ratingLabel = `Factuality: ${label}`;
    y = block(ratingLabel, metaFont, ink, padding, y, contentWidth, Infinity, 32);
  }
  if (reading && reading.scoreState !== 'assessed') {
    y = block('Limited assessment', metaFont, muted, padding, y, contentWidth, 1, 34) + 2;
  } else if (evidenceGap) {
    y = block('Some claims remain unresolved.', metaFont, muted, padding, y, contentWidth, 1, 34) + 2;
  }
  fills.push({x: padding, y, w: contentWidth, h: 2, color: rule});
  y += 14;

  let rankLabel = '';
  if (options.rank !== undefined) {
    const category = options.ranking ? ` · ${rankingCategoryNames[options.ranking]}` : '';
    const risk = options.factualityPoints ?? saved?.harm_composition?.factuality_risk;
    const metric = options.ranking === 'untruthful' && risk != null ? `Factuality risk ${risk}/60` :
      saved?.harm ? `${kind === 'comment' ? 'Reply harm' : 'Harm'} ${saved.harm.score}/100` : '';
    rankLabel = [`Hall of Claims${category} · #${options.rank}`, metric].filter(Boolean).join(' · ');
    y = block(rankLabel, labelFont, linkColor, padding, y, contentWidth, Infinity, 34) + 4;
  }
  const handle = post.account.acct || post.account.username;
  const author = handle ? `@${handle}` : post.account.display_name || 'Unknown author';
  const posted = new Date(post.created_at || '');
  const date = Number.isFinite(+posted) ? posted.toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: 'UTC' }) : '';
  const original = cleanText(post.content_text);
  const attachment = post.media_attachments?.[0];
  const media = attachment?.type === 'video' ? 'Video attachment. ' : attachment ? 'Media attachment. ' : '';
  const transcripts = showImageTranscripts && fact?.screenshot_transcripts
    ? fact.screenshot_transcripts.filter(item => cleanText(item.text).trim()).sort((a, b) => a.image_index - b.image_index)
    : [];
  const imageNumbers = transcripts.length ? numberedImages(post) : [];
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
  const bodies = [
    ...(original.trim() || !transcripts.length ? [{text: original.trim() ? original : `${media}See the original ${kind}.`, transcript: undefined}] : []),
    ...transcripts.map(transcript => ({text: cleanText(transcript.text), transcript})),
  ];
  let finalLine = y;
  for (const [index, {text, transcript}] of bodies.entries()) {
    const groupStart = index === 0 ? 0 : y;
    const attribution = transcript && screenshotAttribution(transcript, imageNumbers[transcript.image_index] || transcript.image_index + 1);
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
  let correction = '';
  let limitation = '';
  let primarySource: Source | undefined;
  if (fact) {
    const checked = factBrief(fact, saved).shown;
    const finding = checked[0];
    const briefTop = y;
    const inset = padding + 20;
    const briefWidth = right - inset - 15;
    const note = reading?.note;
    const scoped = finding && reportedScope(fact, finding.index);
    const selected = scoped ? checked : checked.slice(0, 1);
    const reports = selected.map(result => ({text: result.report, sources: result.sources.slice(0, 1)}));
    const research = fact.claim_research?.find(check => check.rebuttal && check.claim_index === (finding?.index ?? note?.claimIndices?.[0]));
    if (research?.rebuttal) {
      const rebuttal = research.rebuttal;
      const points = [rebuttal.baseline, ...rebuttal.counter_context].filter(point => !!point);
      if (points.length) {
        reports.splice(0, 1, {text: points.map(point => `${point.publisher} ${point.verb} ${point.fact.replace(/\.+$/, '')}.`).join(' '),
          sources: points.flatMap(point => safeUrl(point.source_url) ? [{url: point.source_url, title: point.title}] : [])});
      }
      limitation = rebuttal.framing;
    }
    if (!reports.length) reports.push({text: note?.text || publicExplanation(fact.summary), sources: note?.sources ?? []});
    primarySource = reports[0].sources[0];
    correction = reports[0].text;
    if (scoped) {
      limitation = reportSentences(fact.summary).find(s => /\b(?:do(?:es)? not|unconfirmed|unverified|no independent)\b/i.test(s)) || scoped.qualification;
    } else limitation ||= reading?.scoreLimit || '';
    const cited = new Map<string, Source>();
    put(finding || research ? 'The Actual Truth' : note?.label || 'In brief', labelFont, linkColor, inset, y + 11);
    y += 46;
    if (fact.claims.length > selected.length && selected.length > 0) {
      const coverage = `Selected finding · claim ${finding!.index + 1} of ${fact.claims.length}`;
      y = block(coverage + (!research?.rebuttal && finding!.sources.length > 1 ? ` · 1 of ${finding!.sources.length} sources` : ''),
        metaFont, muted, inset, y, briefWidth, Infinity, 29) + 4;
    }
    for (const report of reports) {
      for (const source of report.sources) cited.set(source.url, source);
      y = block(report.text, `600 27px ${sans}`, ink, inset, y, briefWidth, Infinity, 33) + 7;
    }
    if (limitation && !reports.some(report => report.text.includes(limitation) || !!scoped && report.text.includes(scoped.qualification))) {
      y = block(limitation, metaFont, muted, inset, y, briefWidth, Infinity, 31) + 5;
    }
    for (const doc of cited.values()) {
      const domain = new URL(doc.url).hostname.replace(/^www\./, '');
      y = block(`Source · ${domain}`, metaFont, muted, inset, y, briefWidth, Infinity, 29);
      y = block(doc.title, metaFont, linkColor, inset, y, briefWidth, Infinity, 30) + 4;
    }
    if (correction.length > 700) correction = reportSentences(correction)[0] || correction;
    if (!limitation) {
      limitation = reportSentences(reports[0].text).slice(1).find(sentence =>
        /\b(?:but|however|unverified|unconfirmed|unknown|unclear|do(?:es)? not|did not|has not|is not|could not|cannot|insufficient|no evidence)\b/i.test(sentence)) || '';
    }
    if (correction.includes(limitation)) limitation = '';
    y += 12;
    fills.push({x: padding, y: briefTop, w: contentWidth, h: y - briefTop, color: panel});
    fills.push({x: padding, y: briefTop, w: 5, h: y - briefTop, color: '#9f84c0'});
  }
  const notesEnd = y;

  const teaching = saved && cardTeaching(saved);
  if (teaching) {
    const {verse, judgement} = teaching;
    const verdict = `Judgement: ${judgement.label}`;
    const verdictX = right - measure(verdict, labelFont);
    y += 14;
    put(bibleHeading, labelFont, ink, padding, y);
    put(judgement.latin, metaFont, muted, verdictX - 18 - measure(judgement.latin, metaFont), y);
    put(verdict, labelFont, judgementInk[judgement.label] ?? ink, verdictX, y);
    // Balance a short verse across its lines without adding a new line or page.
    const quote = `“${verse.quote}”`;
    const quoteFont = `400 28px ${serif}`;
    const quoteWidth = measure(quote, quoteFont);
    const lines = Math.ceil(quoteWidth / contentWidth);
    let available = Math.ceil(quoteWidth / lines);
    while (available < contentWidth && lineWrap(ctx, quote, available, lines).truncated) available += 28;
    y = block(quote, quoteFont, ink, padding, y + 38, Math.min(available, contentWidth), Infinity, 35);
    y = block(`${verse.label} (WEB)`, metaFont, linkColor, padding, y + 5, contentWidth, Infinity, 31);
    together.push([notesEnd, y + 26]);
  }
  const archiveID = kind === 'comment' ? options.parent?.id : post.id;
  const reviewUrl = archiveID ? `truthsorta.com/${reviewHash(archiveID, kind === 'comment' ? post.id : undefined)}` : undefined;

  const name = `truthsorta-${post.id}`;
  together.push([notesStart, y + 26]);
  const rank = rankLabel || (harm ? `Harm ${harm.score}/100 · ${severityLabel[harm.level]}` : '');
  const files = await renderPages(ctx, rows, fills, y + 26, together, credits, name, author,
    {verdict: ratingLabel, correction, limitation, source: primarySource, rank, url: reviewUrl, evidenceStart: notesStart, evidenceEnd: notesEnd});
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
