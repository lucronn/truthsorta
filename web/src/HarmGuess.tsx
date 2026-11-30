import { useEffect, useRef, useState } from 'react';
import { fetchGuessConsensus, submitHarmGuess } from './api';
import { severityPalette } from './severity';
import type { GuessConsensus, Level } from './types';

const levels = ['none', 'low', 'medium', 'high', 'critical'] as const;
const labels: Record<Level, string> = {none: 'Minimal', low: 'Low', medium: 'Moderate', high: 'High', critical: 'Critical'};
const browserKey = 'truthsorta-guess-browser';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let browserID: string | undefined;

function getBrowserID() {
  if (browserID) return browserID;
  try {
    const saved = localStorage.getItem(browserKey);
    if (saved && uuid.test(saved)) {
      browserID = saved;
      return saved;
    }
  } catch { /* The current page can still submit a guess. */ }
  browserID = crypto.randomUUID();
  try { localStorage.setItem(browserKey, browserID); } catch { /* Use the page identity. */ }
  return browserID;
}

function ConsensusDistribution({ report }: { report: GuessConsensus }) {
  if (!report.total) return <p>No guesses yet.</p>;
  const most = Math.max(...levels.map(level => report.counts[level]));
  const leaders = levels.filter(level => report.counts[level] === most).map(level => labels[level]);
  return <>
    <p>{report.total.toLocaleString()} {report.total === 1 ? 'guess' : 'guesses'}</p>
    <p>{leaders.length === 1 ? 'Most guessed' : 'Tied for most guesses'} · {leaders.join(', ')}</p>
    <ul className="consensus-levels" aria-label="Guess distribution">
      {levels.map(level => {
        const votes = report.counts[level];
        const percent = Math.round(votes * 100 / report.total);
        return <li key={level} className={`consensus-${level}`}>
          <span>{labels[level]}</span>
          <span className="consensus-track" aria-hidden="true"><i style={{width: `${percent}%`, backgroundColor: `rgb(${severityPalette[level].rgb})`}} /></span>
          <span>{votes.toLocaleString()} · {percent}%</span>
        </li>;
      })}
    </ul>
  </>;
}

export function HarmGuess({ postID, savedLevel, revealed, onReveal }: {
  postID: string; savedLevel: Level; revealed: boolean; onReveal: () => void;
}) {
  const [position, setPosition] = useState(3);
  const [yourGuess, setYourGuess] = useState<Level>();
  const [report, setReport] = useState<GuessConsensus>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const requestPending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const choice = levels[position - 1];

  async function submit() {
    if (requestPending.current) return;
    requestPending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const saved = await submitHarmGuess(postID, choice, getBrowserID());
      if (!mounted.current) return;
      setReport(saved);
      setYourGuess(saved.your_guess);
      onReveal();
    } catch { setFailed(true); }
    finally {
      requestPending.current = false;
      setBusy(false);
    }
  }

  async function reveal() {
    if (requestPending.current) return;
    requestPending.current = true;
    setBusy(true);
    setFailed(false);
    onReveal();
    try { setReport(await fetchGuessConsensus(postID)); }
    catch { setFailed(true); }
    finally {
      requestPending.current = false;
      setBusy(false);
    }
  }

  if (revealed) return <section className="guess-consensus" aria-label="Public consensus">
    {yourGuess && <p className="guess-result">Your guess {labels[yourGuess]} · Saved level {labels[savedLevel]}{yourGuess === savedLevel ? ' · Match' : ''}</p>}
    <h3>Public consensus</h3>
    {busy ? <p role="status">Loading guesses…</p> :
      failed ? <p>Consensus is unavailable. <button className="text-button" onClick={reveal}>Try again</button></p> :
      report && <ConsensusDistribution report={report} />}
  </section>;

  return <form className="score-game" onSubmit={event => { event.preventDefault(); void submit(); }}>
    <label htmlFor={`guess-${postID}`}>Guess the harm level</label>
    <output htmlFor={`guess-${postID}`}>{labels[choice]}</output>
    <input id={`guess-${postID}`} type="range" min="1" max="5" step="1" value={position} aria-valuetext={labels[choice]} disabled={busy}
      style={{accentColor: `rgb(${severityPalette[choice].rgb})`}}
      onChange={event => setPosition(event.currentTarget.valueAsNumber)} />
    <div className="guess-ticks" aria-hidden="true">{levels.map(level => <span key={level} style={{color: severityPalette[level].lightInk}}>{labels[level]}</span>)}</div>
    <div className="guess-actions">
      <button className="secondary-button" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Submit guess'}</button>
      <button className="text-button" type="button" onClick={reveal} disabled={busy}>Reveal review</button>
    </div>
    {failed && <p role="alert">Couldn’t save your guess. Try again or reveal the review.</p>}
  </form>;
}
