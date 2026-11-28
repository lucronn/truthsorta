import { ArrowUpRight, BookOpen, ChevronDown } from 'lucide-react';
import { safeUrl } from './api';
import type { ChristianAlignmentAssessment } from './types';
import './christlike.css';

export const verdictLabels = {
  aligns: 'Aligns',
  in_tension: 'In tension',
  mixed: 'Mixed',
  unclear: 'No clear comparison',
};

export function ChristianAlignment({ assessment, pending = false }: {
  assessment?: ChristianAlignmentAssessment | null;
  pending?: boolean;
}) {
  const verdict = assessment?.verdict;
  const observations = verdict ? [...assessment.signals].sort(
    (a, b) => Number(a.direction === 'supports') - Number(b.direction === 'supports'),
  ) : [];
  const status = verdict ? verdictLabels[verdict] : pending ? 'Pending review' : 'Unavailable';

  return <details className="christian-alignment" data-testid="christian-alignment">
    <summary>
      <span className="christian-label"><BookOpen size={16} aria-hidden="true" />Christian teaching</span>
      <span className={`christian-state christian-${verdict || 'pending'}`}>{status}</span>
      <ChevronDown className="christian-chevron" size={14} aria-hidden="true" />
    </summary>
    <div className="christian-detail">
      <p>How this item’s language compares with selected teachings from the New Testament.</p>
      {observations.length ? <ul className="christian-observations">
        {observations.map(observation => <li key={`${observation.behavior}-${observation.direction}-${observation.excerpt}`}>
          <h4 className={`christian-${observation.direction}`}>{observation.behavior}
            <small>{observation.direction === 'supports' ? 'Aligns' : 'In tension'}</small>
          </h4>
          {observation.source === 'reviewed_claim' ?
            <p className="christian-assertion"><strong>Reviewed assertion</strong> {observation.excerpt}</p> :
            <blockquote>{observation.source === 'image' && <small>Reviewed image</small>}{observation.excerpt}</blockquote>}
          <div className="christian-scripture">
            <a href={safeUrl(observation.scripture.url)} target="_blank" rel="noreferrer">
              {observation.scripture.reference}<ArrowUpRight size={13} aria-hidden="true" />
            </a>
            <p>{observation.scripture.teaching}</p>
          </div>
          <p className="christian-application">{observation.application}</p>
          {safeUrl(observation.fact_source_url) && <a className="christian-fact-source" href={safeUrl(observation.fact_source_url)} target="_blank" rel="noreferrer">
            Evidence from the fact check<ArrowUpRight size={13} aria-hidden="true" />
          </a>}
        </li>)}
      </ul> : <p className="christian-empty">{pending && !verdict ? 'This comparison will appear when the review is ready.' :
        verdict ? 'The saved review gives too little basis to apply a specific teaching.' : 'A completed review is needed for this comparison.'}</p>}
    </div>
  </details>;
}
