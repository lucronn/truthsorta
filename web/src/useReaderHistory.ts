import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { readerRoute } from './readerLinks';

type Position = {y: number; card?: string; focusID?: string; control?: number};
const cardControls = 'button,input,a[href],select,summary,[role="button"][tabindex]';
type Visit = {hash: string; background?: string; position?: Position; move: 'initial' | 'page' | 'review' | 'controls' | 'history'};

function position(element: Element | null): Position {
  const card = element?.closest<HTMLElement>('article[id]');
  const controls = card?.querySelectorAll(cardControls);
  return {y: window.scrollY, card: card?.id, focusID: element?.id || undefined,
    control: element && controls ? Array.from(controls).indexOf(element) : undefined};
}

function focusTarget(saved?: Position): HTMLElement | null {
  if (saved?.focusID) return document.getElementById(saved.focusID);
  if (!saved?.card) return null;
  const card = document.getElementById(saved.card);
  const controls = card?.querySelectorAll<HTMLElement>(cardControls);
  return (saved.control != null && controls?.[saved.control]) || card || null;
}

const knownHash = /^#(?:home|saved|weekly-recap|hall-of-claims|top20|post-\d+(?:\/comment-\d+)?)(?:\?|$)/;

export function useReaderHistory(main: RefObject<HTMLElement | null>) {
  const [visit, setVisit] = useState<Visit>(() => ({hash: window.location.hash, move: 'initial'}));
  const currentHash = useRef(visit.hash);

  const navigate = useCallback((hash: string, move: 'page' | 'review' | 'section' | 'controls' = 'page', opener?: Element | null) => {
    const before = window.location.hash;
    const oldURL = window.location.href;
    if (move === 'section') {
      history.replaceState(history.state, '', hash);
    } else if (move === 'controls') {
      history.replaceState({...history.state, readerPosition: undefined, readerBackground: undefined}, '', hash);
    } else {
      history.replaceState({...history.state, readerPosition: position(opener || document.activeElement)}, '');
      history.pushState({readerVisits: history.state?.readerVisits, readerBackground: move === 'review' ? before || '#home' : undefined,
        readerCanGoBack: true}, '', hash);
    }
    currentHash.current = hash;
    setVisit({hash, background: history.state?.readerBackground, move: move === 'section' ? 'review' : move});
    if (before !== hash) window.dispatchEvent(new HashChangeEvent('hashchange', {oldURL, newURL: window.location.href}));
  }, []);

  useEffect(() => {
    const previous = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    const changed = () => {
      if (currentHash.current === window.location.hash) return;
      currentHash.current = window.location.hash;
      setVisit({hash: currentHash.current, background: history.state?.readerBackground,
        position: history.state?.readerPosition, move: 'history'});
    };
    const clicked = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#"]') : null;
      if (!link || link.target) return;
      const profile = readerRoute(link.hash).authorKey;
      if (!profile && !knownHash.test(link.hash)) return;
      event.preventDefault();
      if (profile && link.hash === history.state?.readerBackground) {
        history.back();
        return;
      }
      if (link.hash === window.location.hash) {
        main.current?.focus({preventScroll: true});
        window.scrollTo(0, 0);
        return;
      }
      navigate(link.hash, 'page', link);
    };
    document.addEventListener('click', clicked);
    window.addEventListener('hashchange', changed);
    window.addEventListener('popstate', changed);
    return () => {
      history.scrollRestoration = previous;
      document.removeEventListener('click', clicked);
      window.removeEventListener('hashchange', changed);
      window.removeEventListener('popstate', changed);
    };
  }, [navigate, main]);

  useLayoutEffect(() => {
    if (visit.move === 'controls' || visit.move === 'review' || visit.move === 'initial') return;
    if (document.querySelector('.review-dialog[open]')) return;
    const saved = visit.position;
    const restore = () => {
      const target = focusTarget(saved);
      if (!target && saved?.card) return false;
      (target || main.current)?.focus({preventScroll: true});
      window.scrollTo(0, saved?.y || 0);
      return true;
    };
    if (restore()) return;
    // On Back after a reload, wait for the card from that history entry to render.
    const observer = new MutationObserver(() => { if (restore()) observer.disconnect(); });
    observer.observe(main.current!, {subtree: true, childList: true});
    return () => observer.disconnect();
  }, [visit, main]);

  return {visit, navigate};
}
