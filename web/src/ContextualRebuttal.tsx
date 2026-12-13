import { SourceRefs } from './ReviewSources';
import type { ContextFinding, ContextRebuttal } from './types';

export function attributedStatement(point: ContextFinding) {
  return point.publisher + ' ' + point.verb + ' ' + point.fact.replace(/\.+$/, '') + '.';
}

export function ContextualRebuttal({ report }: { report: ContextRebuttal }) {
  const points = report.baseline ? [report.baseline, ...report.counter_context] : report.counter_context;
  function citation(point: ContextFinding) {
    return <SourceRefs urls={[point.source_url]} />;
  }
  return <div className="contextual-rebuttal">
    <h4>Framing</h4><p>{report.framing}</p>
    {points.length > 0 && <>
      <h4>Correction to this passage</h4>
      {report.baseline ? <p>{attributedStatement(report.baseline)}{citation(report.baseline)}</p>
        : <p>The cited records do not establish a comparable baseline for this passage.</p>}
      {report.counter_context.length > 0 && <ul>{report.counter_context.map(point =>
        <li key={point.topic}><strong>{point.topic}</strong>{' · '}{attributedStatement(point)}{citation(point)}</li>)}</ul>}
    </>}
  </div>;
}
