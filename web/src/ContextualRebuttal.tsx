import type { ContextFinding, ContextRebuttal } from './types';

export function attributedStatement(point: ContextFinding) {
  return point.publisher + ' ' + point.verb + ' ' + point.fact.replace(/\.+$/, '') + '.';
}

export function ContextualRebuttal({ report, passage }: { report: ContextRebuttal; passage: boolean }) {
  if (!passage) return <div className="contextual-rebuttal">
    <p>{report.framing}{report.baseline && ' ' + attributedStatement(report.baseline)}</p>
    {!!report.counter_context.length && <p>{report.counter_context.map(attributedStatement).join(' ')}</p>}
  </div>;
  const points = report.baseline ? [report.baseline, ...report.counter_context] : report.counter_context;
  return <div className="contextual-rebuttal">
    <h4>Framing</h4><p>{report.framing}</p>
    {points.length > 0 && <>
      <h4>Correction to this passage</h4>
      {report.baseline ? <p>{attributedStatement(report.baseline)}</p>
        : <p>The cited records do not establish a comparable baseline for this passage.</p>}
      {report.counter_context.length > 0 && <ul>{report.counter_context.map(point =>
        <li key={point.topic}><strong>{point.topic}</strong>{' · '}{attributedStatement(point)}</li>)}</ul>}
    </>}
  </div>;
}
