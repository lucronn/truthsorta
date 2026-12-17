import { BookOpen, ChevronDown } from 'lucide-react';
import { safeUrl } from './api';
import { scriptureExcerpt, scripturePassage } from './scriptureExcerpts';
import type { ChristianAlignmentAssessment, ChristianObservation, Level, Review } from './types';
import './christlike.css';

export const bibleHeading = 'The Bible says...';

function christianJudgment(verdict: ChristianAlignmentAssessment['verdict'], level?: Level) {
  if (verdict === 'in_tension') {
    return level === 'critical' || level === 'high' ? {latin: 'Gehenna', label: 'HELL'} : {latin: 'Reprehensio', label: 'REBUKE'};
  }
  if (verdict === 'aligns') return {latin: 'Concordia', label: 'AMEN'};
  if (verdict === 'mixed') return {latin: 'Mixtum', label: 'MIXED'};
}

const violentConduct = new Set(['Promoting violence or intimidation', 'Calling for summary punishment', 'Urging force to settle a dispute']);

function leadingChristianObservation(signals: ChristianAlignmentAssessment['signals']) {
  const primary = signals.find(signal => signal.primary);
  if (primary) return primary;
  // Cached assessments from older readers did not identify a primary observation.
  const clashes = signals.filter(signal => signal.direction === 'clashes');
  return clashes.find(signal => violentConduct.has(signal.behavior))
    || clashes.find(signal => signal.behavior !== 'An assertion contradicted by evidence') || clashes[0] || signals[0];
}

function cardObservation({verdict, signals}: ChristianAlignmentAssessment) {
  const matching = signals.filter(signal =>
    verdict === 'mixed' || signal.direction === (verdict === 'aligns' ? 'supports' : 'clashes'));
  return leadingChristianObservation(matching.filter(signal => scriptureExcerpt(signal.scripture.reference)));
}

export function cardTeaching(review: Review) {
  const assessment = review.christlike;
  if (!assessment) return;
  const judgement = christianJudgment(assessment.verdict, review.content_harm?.level ?? review.fact_check?.content_harm.level);
  if (!judgement) return;
  const observation = cardObservation(assessment);
  const verse = observation && scriptureExcerpt(observation.scripture.reference);
  if (verse) return {verse, judgement, observation};
}

export type Teaching = NonNullable<ReturnType<typeof cardTeaching>>;

export function Judgement({label}: {label: string}) {
  return <span className="bible-judgement" role="group" aria-label="Biblical judgement">
    <strong data-verdict={label}>{label}</strong>
  </span>;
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
  const {behavior, direction, scripture: {reference, teaching}} = observations[0];
  const scripture = scripturePassage(reference);
  const supports = direction === 'supports';
  const needsDirection = verdict === 'mixed' || verdict === 'unclear' || (verdict === 'aligns') !== supports;
  const evidence = groupObservations(observations, item => JSON.stringify([item.source, safeUrl(item.fact_source_url)]));
  return <li>
    <h4 className={`christian-${direction}`}>{behavior}{needsDirection && <small>{supports ? 'Aligns' : 'In tension'}</small>}</h4>
    <div className="christian-scripture">
      <strong>{reference}</strong>
      {scripture ? <>
        <small className="christian-translation">World English Bible Classic</small>
        <blockquote className="christian-verse-text" cite={scripture.url}>
          {scripture.verses.map(({number, text}) => <p key={number}><sup>{number}</sup> {text}</p>)}
        </blockquote>
      </> : <p>Teaching summary · {teaching}</p>}
    </div>
    {evidence.map(([key, examples]) => {
      const {source} = examples[0];
      const scope = source === 'reviewed_claim' ? (examples.length === 1 ? 'Reviewed assertion' : 'Reviewed assertions')
        : source === 'image' ? 'Evidence from the shared image' : undefined;
      return <div className="christian-evidence" key={key}>
        {scope && <p className="christian-scope">{scope}</p>}
        <ul className="christian-examples" aria-label={scope || 'Original wording'}>
          {examples.map(({excerpt, application}, index) => <li key={index}>
            {source === 'text' ? <blockquote>{excerpt}</blockquote> : <p className="christian-assertion">{excerpt}</p>}
            <p className="christian-application">{application}</p>
          </li>)}
        </ul>
      </div>;
    })}
  </li>;
}

export function ChristianAlignment({ assessment, contentLevel }: {
  assessment?: ChristianAlignmentAssessment | null;
  contentLevel?: Level;
}) {
  const verdict = assessment?.verdict;
  if (!assessment || !verdict) return null;
  const lead = cardObservation(assessment) ?? leadingChristianObservation(assessment.signals);
  const observations = lead ? [lead, ...assessment.signals.filter(signal => signal !== lead).sort(
    (a, b) => Number(a.direction === 'supports') - Number(b.direction === 'supports'),
  )] : [];
  const judgment = christianJudgment(verdict, contentLevel);
  const preview = lead && scriptureExcerpt(lead.scripture.reference);
  const label = <span className="christian-label"><BookOpen size={16} aria-hidden="true" />{preview ? bibleHeading : 'Christian teaching'}</span>;
  const state = <span className="christian-state">
    {judgment ? <><span className="christian-latin" lang="la">{judgment.latin}</span>
      <Judgement label={judgment.label} /></> : 'No clear comparison'}
  </span>;
  if (!lead) return <div className="christian-status" data-testid="christian-alignment">
    {label}{state}
    {assessment.evidence_note && <p>{assessment.evidence_note}</p>}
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
      <span className="christian-verse-preview">
        <strong>{lead.source === 'image' && 'Shared image · '}{lead.behavior}</strong>
        {preview && <><q cite={preview.url}>{preview.quote}</q> <small>{preview.label} · WEB</small></>}
      </span>
    </summary>
    <ul className="christian-observations">
      {readings.map(([key, group]) => <TeachingReading key={key} observations={group} verdict={verdict} />)}
    </ul>
  </details>;
}
