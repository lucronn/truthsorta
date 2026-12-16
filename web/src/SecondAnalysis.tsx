import { useEffect, useId, useState } from 'react';
import { ChevronDown, FileSearch } from 'lucide-react';
import { APIError } from './api';
import { showImageTranscripts } from './readerFeatures';
import { numberedImages } from './reviewImages';
import { fetchSecondAnalysis, secondAnalysisPath, type AnalysisEvidence, type AnalysisFinding, type SecondAnalysisReport } from './secondAnalysisApi';
import { safeUrl } from './text';
import type { Post, Source } from './types';
import './second-analysis.css';

type RequestIntent = 'open' | 'check' | 'retry';
type AnalysisState =
  | {phase: 'loading' | 'processing' | 'waiting'}
  | {phase: 'error'; message: string; retryAt?: Date}
  | {phase: 'ready'; report: SecondAnalysisReport; applied: string[]};

function failureMessage(code?: string | null) {
  switch (code) {
    case 'post_not_found':
    case 'comment_not_found': return 'The second reviewer needs a published review for this item.';
    case 'review_rate_limited':
    case 'review_openai_rate_limited':
    case 'review_quota_exhausted':
    case 'review_openai_quota_exhausted': return 'The second reviewer has reached its request limit.';
    case 'agent_timeout':
    case 'deadline_exceeded': return 'The second reviewer ran out of time.';
    case 'agent_invalid_response': return 'The second reviewer could not produce a verified report.';
    case 'agent_unconfigured': return 'The second reviewer is unavailable.';
    default: return 'The second analysis could not be loaded.';
  }
}

function useAnalysis(path: string) {
  const [state, setState] = useState<AnalysisState>({phase: 'loading'});
  const [attempt, setAttempt] = useState<{intent: RequestIntent}>({intent: 'open'});
  useEffect(() => {
    let closed = false;
    let timer: number | undefined;
    let polls = 0;
    const deadline = Date.now() + 120_000;
    async function load(intent: RequestIntent) {
      try {
        let result = await fetchSecondAnalysis(path);
        if (closed) return;
        if (result.status === 'available' && intent !== 'check' &&
            (!result.error_code || intent === 'retry') && (result.retry_after_seconds ?? 0) <= 0) {
          setState({phase: 'processing'});
          result = await fetchSecondAnalysis(path, 'POST');
          if (closed) return;
        }
        if (result.status === 'ready' && result.report && Array.isArray(result.report.findings) &&
            Array.isArray(result.report.reviewer_checks) && Array.isArray(result.applied_checks)) {
          setState({phase: 'ready', report: result.report, applied: result.applied_checks});
        } else if (result.status === 'processing') {
          const delay = Math.max(1, result.retry_after_seconds ?? 3) * 1000;
          if (polls >= 20 || Date.now() + delay > deadline) {
            setState({phase: 'waiting'});
          } else {
            setState({phase: 'processing'});
            polls++;
            timer = window.setTimeout(() => void load('check'), delay);
          }
        } else {
          const cooldown = Math.max(0, result.retry_after_seconds ?? 0) * 1000;
          const message = result.status === 'available' && !result.error_code
            ? 'The saved review is ready for a second analysis.' : failureMessage(result.error_code);
          setState({phase: 'error', message, retryAt: cooldown ? new Date(Date.now() + cooldown) : undefined});
          if (cooldown) timer = window.setTimeout(() => setState({phase: 'error', message}), cooldown);
        }
      } catch (error) {
        if (!closed) setState({phase: 'error', message: failureMessage(error instanceof APIError ? error.code : undefined)});
      }
    }
    void load(attempt.intent);
    return () => { closed = true; window.clearTimeout(timer); };
  }, [path, attempt]);

  function retry(intent: 'retry' | 'check') {
    setState({phase: 'loading'});
    setAttempt({intent});
  }
  return {state, retry};
}

const sectionTitles: Record<AnalysisFinding['section'], string> = {
  review_gaps: 'Omissions and evidence gaps',
  rhetoric_and_harm: 'Missed rhetoric and harm',
  counterreadings: 'Counterreadings',
};

function Evidence({evidence, isReply, images}: {evidence: AnalysisEvidence; isReply: boolean; images: number[]}) {
  const {origin, image_index, claim_index, speaker} = evidence;
  const link = safeUrl(evidence.source_url);
  let label: string;
  switch (origin) {
    case 'post': label = isReply ? 'Parent post' : 'Post text'; break;
    case 'comment': label = 'Reply text'; break;
    case 'source': label = 'Source passage'; break;
    case 'reviewed_claim': label = 'Saved review'; break;
    case 'screenshot': {
      if (!showImageTranscripts) return null;
      const number = image_index == null ? undefined : images[image_index];
      label = number ? `Image ${number} transcript` :
        `Saved screenshot transcript${image_index == null ? '' : ' ' + (image_index + 1)}`;
      break;
    }
  }
  return <figure className="second-evidence">
    <blockquote>{evidence.quote}</blockquote>
    <figcaption>
      <span>{label}{claim_index != null && ` · Claim ${claim_index + 1}`}{speaker && ` · ${speaker}`}
        {origin === 'screenshot' && !speaker && ' · Speaker unclear'}
        {evidence.uncertain && <strong> · {origin === 'screenshot' ? 'Transcription uncertain' : 'Evidence uncertain'}</strong>}
      </span>
      {link && <span>{new URL(link).hostname.replace(/^www\./, '')}</span>}
    </figcaption>
  </figure>;
}

// Preserve the scope of the second reading while image text is hidden.
const imageLimits = new Map([
  ['The second reading used saved text and transcripts. It did not inspect the original media.', 'The second reviewer relied on saved text and did not inspect the original media.'],
  ['At least one attached image has no saved transcript.', 'Text from at least one image was unavailable for this analysis.'],
  ['The original review marked at least one screenshot transcript as uncertain.', 'The original reviewer was unsure of some wording in an image.'],
]);

function Report({report, applied, item, isReply}: {report: SecondAnalysisReport; applied: string[]; item: Post; isReply: boolean}) {
  const id = useId();
  const images = numberedImages(item);
  const findings = report.findings.map((finding, index) => ({finding, id: `${id}-finding-${index}`}));
  const attribution = {item_author: isReply ? 'Reply author' : 'Post author', quoted_speaker: 'Quoted speaker',
    review: 'Original review', unclear: 'Attribution uncertain'};
  function showFinding(findingID: string) {
    const heading = document.getElementById(findingID);
    heading?.focus({preventScroll: true});
    heading?.scrollIntoView({block: 'start'});
  }
  return <div className="second-report">
    <p className="second-byline">Independent review · <time dateTime={report.checked_at}>
      {new Date(report.checked_at).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'})}
    </time> · {report.model}</p>
    {!findings.length && <p>The second reviewer found no material issues with the original review in the saved evidence.</p>}
    {Object.entries(sectionTitles).map(([section, title]) => {
      const group = findings.filter(({finding}) => finding.section === section);
      return group.length > 0 && <section key={section} aria-labelledby={`${id}-${section}`}>
        <h4 id={`${id}-${section}`}>{title}</h4>
        {group.map(({finding, id: findingID}) => <article key={findingID} className="second-finding" aria-labelledby={findingID}>
          <h5 id={findingID} tabIndex={-1}>{finding.title}</h5>
          <p className="second-finding-status">{finding.status === 'supported' ? 'Supported by evidence' : 'Possible interpretation'} · {attribution[finding.attribution]}</p>
          <p>{finding.explanation}</p>
          {finding.evidence.map((evidence, i) => <Evidence key={i} evidence={evidence} isReply={isReply} images={images} />)}
          <dl className="second-alternative"><dt>Alternative reading</dt><dd>{finding.alternative_reading}</dd></dl>
        </article>)}
      </section>;
    })}
    {!!report.limitations?.length && <section aria-labelledby={id + '-limits'}>
      <h4 id={id + '-limits'}>Limits of this analysis</h4>
      <ul>{report.limitations.map(limit => <li key={limit}>{showImageTranscripts ? limit : imageLimits.get(limit) ?? limit}</li>)}</ul>
    </section>}
    <section aria-labelledby={id + '-checks'}>
      <h4 id={id + '-checks'}>Future reviewer checks</h4>
      {report.reviewer_checks.length ? <ul className="second-checks">{report.reviewer_checks.map(check =>
        <li key={check.id}>
          <p>{check.instruction}</p>
          <small>{applied.includes(check.id) ? 'Active for future reviews' : 'Suggested only'}</small>
          {findings.filter(({finding}) => finding.lesson_ids.includes(check.id)).map(({finding, id: findingID}) =>
            <button key={findingID} type="button" onClick={() => showFinding(findingID)}>Evidence for this check · {finding.title}</button>)}
        </li>)}</ul> : <p>No new checks proposed.</p>}
    </section>
  </div>;
}

const statusMessages = {
  loading: 'Looking for a saved second analysis…',
  processing: 'Preparing the second analysis…',
  waiting: 'The second analysis is still in progress.',
  ready: 'Second analysis ready.',
};

type PublishSources = (sources: Source[]) => void;

function AnalysisBody({path, item, isReply, toggleID, onSources}: {path: string; item: Post; isReply: boolean; toggleID: string; onSources: PublishSources}) {
  const {state, retry} = useAnalysis(path);
  const report = state.phase === 'ready' ? state.report : undefined;
  useEffect(() => {
    if (!report) return;
    const urls = new Set(report.findings.flatMap(finding => finding.evidence.flatMap(evidence => {
      const url = safeUrl(evidence.source_url);
      return url ? [url] : [];
    })));
    onSources([...urls].map(url => ({url, title: ''})));
    return () => onSources([]);
  }, [report, onSources]);
  const status = state.phase === 'error' ? state.message : statusMessages[state.phase];
  const action = state.phase === 'error' ? 'retry' : state.phase === 'waiting' ? 'check' : undefined;
  return <>
    <p role="status" className={state.phase === 'ready' ? 'visually-hidden' : 'second-status'}>{status}{state.phase === 'error' && state.retryAt &&
      <> Try again after <time dateTime={state.retryAt.toISOString()}>{state.retryAt.toLocaleString(undefined,
        {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit'})}</time>.</>}</p>
    {state.phase === 'ready' && <Report report={state.report} applied={state.applied} item={item} isReply={isReply} />}
    {action && <button className="secondary-button second-retry" type="button" disabled={state.phase === 'error' && !!state.retryAt} onClick={() => {
      document.getElementById(toggleID)?.focus({preventScroll: true});
      retry(action);
    }}>{action === 'retry' ? 'Try again' : 'Check status'}</button>}
  </>;
}

export function SecondAnalysis({item, parent, onSources}: {item: Post; parent?: Post; onSources: PublishSources}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const path = secondAnalysisPath(parent?.id ?? item.id, parent ? item.id : undefined);
  return <section className="second-analysis" aria-labelledby={id}>
    <h3><button id={id} className="second-toggle" type="button" aria-expanded={expanded} aria-controls={id + '-body'}
      onClick={() => setExpanded(open => !open)}>
      <FileSearch size={17} aria-hidden="true" />Second analysis<ChevronDown size={16} aria-hidden="true" />
    </button></h3>
    <div className="second-body" id={id + '-body'} hidden={!expanded}>
      {expanded && <AnalysisBody key={path} path={path} item={item} isReply={!!parent} toggleID={id} onSources={onSources} />}
    </div>
  </section>;
}
