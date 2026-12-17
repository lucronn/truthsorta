import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { FeedView } from './readerLinks';
import type { ArchiveFilter } from './types';

const postTypes = [['all', 'Posts'], ['media', 'Media']] as const;
const filters = [
  ['claims', 'With claims'],
  ['reviewed', 'All reviewed'],
  ['high_harm', 'High harm'],
] as const;

type PostType = typeof postTypes[number][0];

export function FeedTabs({ tab, filter, onChange }: {
  tab: PostType; filter?: ArchiveFilter; onChange: (update: Partial<FeedView>) => void;
}) {
  const [open, setOpen] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const selectedLabel = filters.find(([key]) => key === filter)?.[1];

  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: Event) {
      if (!picker.current?.contains(event.target as Node)) setOpen(false);
    }
    function close() { setOpen(false); }
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    window.addEventListener('hashchange', close);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      window.removeEventListener('hashchange', close);
    };
  }, [open]);

  function switchTab(type: PostType) {
    setOpen(false);
    onChange({media: type === 'media'});
    document.getElementById('feed-tab-' + type)?.focus();
  }

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, type: PostType) {
    if (type === tab && filter && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    switchTab(event.key === 'Home' ? 'all' : event.key === 'End' ? 'media' : type === 'all' ? 'media' : 'all');
  }

  function closeMenu() {
    setOpen(false);
    trigger.current?.focus();
  }

  function handleMenuKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      closeMenu();
      return;
    }
    const count = filters.length;
    let next: number;
    switch (event.key) {
      case 'ArrowDown': next = (index + 1) % count; break;
      case 'ArrowUp': next = (index + count - 1) % count; break;
      case 'Home': next = 0; break;
      case 'End': next = count - 1; break;
      default: return;
    }
    event.preventDefault();
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
  }

  return <div className="feed-type-picker" ref={picker}>
    <div className="feed-tabs" role="tablist" aria-label="Post type">
      {postTypes.map(([type, label]) => {
        const selected = type === tab;
        const hasMenu = selected && !!filter;
        return <button key={type} type="button" id={'feed-tab-' + type} role="tab" aria-label={label}
          ref={selected ? trigger : undefined} className={selected ? 'active' : ''}
          tabIndex={selected ? 0 : -1} aria-selected={selected} aria-controls="feed-results"
          aria-haspopup={hasMenu ? 'menu' : undefined} aria-expanded={hasMenu ? open : undefined}
          aria-description={hasMenu ? 'Filter: ' + selectedLabel : undefined}
          onClick={() => hasMenu ? setOpen(!open) : switchTab(type)}
          onKeyDown={event => handleTabKey(event, type)}>
          <span>{label}{hasMenu && <ChevronDown size={15} aria-hidden="true" />}</span>
          {hasMenu && <small>{selectedLabel}</small>}
        </button>;
      })}
    </div>
    {open && filter && <div className="feed-filter-menu" role="menu" aria-label="Feed filters" data-tab={tab}>
      {filters.map(([value, label], index) =>
        <button key={value} type="button" role="menuitemradio" aria-checked={filter === value}
          autoFocus={filter === value} tabIndex={-1} onKeyDown={event => handleMenuKey(event, index)}
          aria-description={value === 'claims' ? 'Browse scored posts with checkable claims. Search also includes completed claim reviews without a harm score.' : undefined}
          onClick={() => {
            closeMenu();
            if (value !== filter) onChange({filter: value});
          }}>
          {label}{filter === value && <Check size={17} aria-hidden="true" />}
        </button>)}
    </div>}
  </div>;
}
