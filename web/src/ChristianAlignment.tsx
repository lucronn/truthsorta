import { ArrowUpRight, BookOpen, ChevronDown } from 'lucide-react';
import { safeUrl } from './api';
import { scriptureExcerpt, scripturePassage } from './scriptureExcerpts';
import type { ChristianAlignmentAssessment, ChristianObservation, Level } from './types';
import './christlike.css';

export const verdictLabels = {
  aligns: 'Aligns',
  in_tension: 'In tension',
  mixed: 'Mixed',
  unclear: 'No clear comparison',
};

export function christianJudgment(verdict: ChristianAlignmentAssessment['verdict'], level?: Level) {
  if (verdict === 'in_tension') {
    return level === 'critical' || level === 'high' ? {latin: 'Gehenna', label: 'HELL'} : {latin: 'Reprehensio', label: 'REBUKE'};
  }
  if (verdict === 'aligns') return {latin: 'Concordia', label: 'AMEN'};
  if (verdict === 'mixed') return {latin: 'Mixtum', label: 'MIXED'};
}

export function leadingChristianObservation(signals: ChristianAlignmentAssessment['signals']) {
  return signals.find(signal => signal.direction === 'clashes' && signal.behavior === 'Promoting violence or intimidation')
    || signals.find(signal => signal.direction === 'clashes') || signals[0];
}

function groupObservations(observations: ChristianObservation[], keyFor: (observation: ChristianObservation) => string) {
  const groups = new Map<string, ChristianObservation[]>();
  for (const observation of observations) {
    const key = keyFor(observation);
    const group = groups.get(key);
    if (group) group.push(observation);
    else groups.set(key, [observation]);
  }
  return [...groups];
}

function TeachingReading({ observations, verdict }: {
  observations: ChristianObservation[]; verdict: ChristianAlignmentAssessment['verdict'];
}) {
  const {behavior, direction, scripture: {reference, url, teaching}} = observations[0];
  const scripture = scripturePassage(reference);
  const href = scripture?.url || safeUrl(url);
  const supports = direction === 'supports';
  const needsDirection = verdict === 'mixed' || verdict === 'unclear' || (verdict === 'aligns') !== supports;
  const evidence = groupObservations(observations, item => JSON.stringify([item.source, safeUrl(item.fact_source_url)]));
  return <li>
    <h4 className={`christian-${direction}`}>{behavior}{needsDirection && <small>{supports ? 'Aligns' : 'In tension'}</small>}</h4>
    <div className="christian-scripture">
      {href ? <a href={href} target="_blank" rel="noreferrer">{reference}<ArrowUpRight size={13} aria-hidden="true" /></a> : <strong>{reference}</strong>}
      {scripture ? <>
        <small className="christian-translation" title="World English Bible Classic">WEB</small>
        <blockquote className="christian-verse-text" cite={scripture.url}>
          {scripture.verses.map(({number, text}) => <p key={number}><sup>{number}</sup> {text}</p>)}
        </blockquote>
      </> : <p>Teaching summary · {teaching}</p>}
    </div>
    {evidence.map(([key, examples]) => {
      const {source, fact_source_url} = examples[0];
      const factSource = safeUrl(fact_source_url);
      const scope = source === 'reviewed_claim' ? (examples.length === 1 ? 'Reviewed assertion' : 'Reviewed assertions')
        : source === 'image' ? 'Reviewed image' : undefined;
      return <div className="christian-evidence" key={key}>
        {scope && <p className="christian-scope">{scope}</p>}
        <ul className="christian-examples" aria-label={scope || 'Original wording'}>
          {examples.map(({excerpt, application}, index) => <li key={index}>
            {source === 'reviewed_claim' ? <p className="christian-assertion">{excerpt}</p> : <blockquote>{excerpt}</blockquote>}
            <p className="christian-application">{application}</p>
          </li>)}
        </ul>
        {factSource && <a className="christian-fact-source" href={factSource} target="_blank" rel="noreferrer">
          Evidence from the fact check<ArrowUpRight size={13} aria-hidden="true" />
        </a>}
      </div>;
    })}
  </li>;
}

export function ChristianAlignment({ assessment, contentLevel }: {
  assessment?: ChristianAlignmentAssessment | null;
  contentLevel?: Level;
}) {
  const verdict = assessment?.verdict;
  const observations = verdict ? [...assessment.signals].sort(
    (a, b) => Number(a.direction === 'supports') - Number(b.direction === 'supports'),
  ) : [];
  if (!verdict || verdict === 'unclear' && assessment?.evidence_note) return null;
  const status = verdictLabels[verdict];
  const judgment = christianJudgment(verdict, contentLevel);
  const lead = leadingChristianObservation(observations);
  const preview = lead && scriptureExcerpt(lead.scripture.reference);
  const label = <span className="christian-label"><BookOpen size={16} aria-hidden="true" />Christian teaching</span>;
  const state = <span className={`christian-state christian-${verdict}`}>
    {judgment && <span className="christian-latin" lang="la">{judgment.latin}</span>}<span>{status}</span>
  </span>;
  if (!lead) return <div className="christian-status" data-testid="christian-alignment">
    {label}{state}
    {verdict !== 'unclear' && <p>The saved review gives too little basis to apply a specific teaching.</p>}
  </div>;
  const readings = groupObservations(observations, ({behavior, direction, scripture}) => {
    const passage = scripturePassage(scripture.reference);
    const citation = passage ? [passage.chapter, passage.verses.map(verse => verse.number)]
      : [scripture.reference, safeUrl(scripture.url), scripture.teaching];
    return JSON.stringify([behavior, direction, citation]);
  });

  return <details className="christian-alignment" data-testid="christian-alignment">
    <summary>
      {label}{state}
      <ChevronDown className="christian-chevron" size={14} aria-hidden="true" />
      {preview && <span className="christian-verse-preview">
        <q cite={preview.url}>{preview.quote}</q> <small>{preview.label} · WEB</small>
      </span>}
    </summary>
    <ul className="christian-observations">
      {readings.map(([key, group]) => <TeachingReading key={key} observations={group} verdict={verdict} />)}
    </ul>
  </details>;
}
