import { safeUrl } from './text';
import type { ContextFinding, ContextRebuttal } from './types';

function statement(point: ContextFinding) {
  return point.publisher + ' ' + point.verb + ' ' + point.fact.replace(/\.+$/, '') + '.';
}

export function ContextualRebuttal({ report }: { report: ContextRebuttal }) {
  const points = report.baseline ? [report.baseline, ...report.counter_context] : report.counter_context;
  const sources = [...new Map(points.flatMap(point => {
    const url = safeUrl(point.source_url);
    return url ? [[url, point.title] as const] : [];
  }))];
  function citation(point: ContextFinding) {
    const index = sources.findIndex(([url]) => url === safeUrl(point.source_url));
    return index >= 0 && <sup aria-label={`Source ${index + 1}`}>[{index + 1}]</sup>;
  }
  return <div className="contextual-rebuttal">
    <h4>Framing</h4><p>{report.framing}</p>
    {points.length > 0 && <>
      <h4>Correction to this passage</h4>
      {report.baseline ? <p>{statement(report.baseline)}{citation(report.baseline)}</p>
        : <p>The cited records do not establish a comparable baseline for this passage.</p>}
      {report.counter_context.length > 0 && <ul>{report.counter_context.map(point =>
        <li key={point.topic}><strong>{point.topic}</strong>{' · '}{statement(point)}{citation(point)}</li>)}</ul>}
      <h4>Sources</h4>
      <ol className="context-sources">{sources.map(([url, title]) =>
        <li key={url}><a href={url} target="_blank" rel="noreferrer">{title}</a></li>)}</ol>
    </>}
  </div>;
}
