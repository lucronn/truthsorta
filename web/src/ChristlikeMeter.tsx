import { ChevronDown, HeartHandshake } from 'lucide-react';
import type { ChristlikeAssessment } from './types';
import './christlike.css';

const traits = {
  compassion: 'Compassion',
  humility: 'Humility',
  mercy: 'Mercy',
  care_for_vulnerable: 'Care for vulnerable people',
};

export function ChristlikeMeter({ assessment, pending = false }: {
  assessment?: ChristlikeAssessment | null;
  pending?: boolean;
}) {
  const score = assessment?.score;
  const status = pending ? 'Pending review' : assessment ? 'No clear signal' : 'Unavailable';
  return <details className="christlike-meter" data-testid="christlike-meter">
    <summary>
      <span className="christlike-label"><HeartHandshake size={16} aria-hidden="true" />Christ-like</span>
      {score != null ? <>
        <span className="christlike-track" aria-hidden="true">
          <span style={{ width: `${score}%` }} />
        </span>
        <span className="christlike-value"><b>{score}</b><small>/100</small></span>
      </> : <span className="christlike-state">{status}</span>}
      <ChevronDown className="christlike-chevron" size={14} aria-hidden="true" />
    </summary>
    <div className="christlike-detail">
      <p>Reads what this item expresses about compassion, humility, mercy, and care for vulnerable people. It does not rate the author’s faith.</p>
      {assessment?.signals.length ? <ul className="christlike-signals">
        {assessment.signals.map(signal => <li key={`${signal.trait}-${signal.direction}`}>
          <span className={`christlike-${signal.direction}`}><strong>{traits[signal.trait]}</strong> · {signal.direction === 'supports' ? 'Aligns' : 'Clashes'}{signal.source === 'image' ? ' · Reviewed image' : ''}</span>
          <blockquote>{signal.excerpt}</blockquote>
        </li>)}
      </ul> : <p className="christlike-empty">{pending ? 'The meter uses the completed review and the original text.' : assessment ? 'This item had too little qualifying evidence for a score.' : 'A completed review is needed to score this item.'}</p>}
      <p className="christlike-rule">Four traits, equally weighted. Opposing signals within a trait cancel. This reading is separate from harm and factuality.</p>
    </div>
  </details>;
}
