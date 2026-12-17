import { useEffect, useRef, useState } from 'react';
import { Check, Link2, Share } from 'lucide-react';

export function ReviewLink({href, compact = false}: {href: string; compact?: boolean}) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle');
  const manualInput = useRef<HTMLInputElement>(null);
  const native = compact && typeof navigator.share === 'function';
  const copied = status === 'copied';
  const action = native ? 'Share review' : 'Copy review link';
  const Icon = copied ? Check : native ? Share : Link2;

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setStatus('idle'), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function share() {
    if (native) {
      try {
        await navigator.share({title: document.title, url: href});
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(href);
      setStatus('copied');
    } catch {
      setStatus('manual');
      manualInput.current?.select();
    }
  }

  return <>
    <button className={compact ? 'icon-button review-link' : 'text-button'} type="button"
      onClick={share} title={action} aria-label={copied ? 'Link copied. ' + action + ' again' : action}>
      <Icon size={compact ? 19 : 15} aria-hidden="true" />
      <span aria-live="polite">{copied ? 'Link copied' : compact ? null : action}</span>
    </button>
    {status === 'manual' && <label className="manual-review-link">Review link
      <input ref={manualInput} readOnly value={href} autoFocus onFocus={event => event.currentTarget.select()} />
    </label>}
  </>;
}
