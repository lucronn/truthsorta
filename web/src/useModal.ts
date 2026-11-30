import { useLayoutEffect, type MouseEventHandler, type RefObject } from 'react';

/** Safari does not focus buttons on a click or tap. Record the actual opener for showModal(). */
export function modalTrigger(open: () => void): MouseEventHandler<HTMLButtonElement> {
  return event => {
    event.currentTarget.focus({ preventScroll: true });
    open();
  };
}

export function dismissOnBackdrop(close: () => void): MouseEventHandler<HTMLDialogElement> {
  return event => {
    if (event.target !== event.currentTarget) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
  };
}

export function useModal(ref: RefObject<HTMLDialogElement | null>) {
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    function trap(event: KeyboardEvent) {
      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
      // WebKit can skip buttons and jump to browser chrome before reaching the last control.
      const controls = [...dialog.querySelectorAll<HTMLElement>('button,a[href],input,select,textarea,summary,[tabindex]')]
        .filter(el => !el.matches(':disabled,[tabindex="-1"],[inert],[inert] *,details:not([open]) > :not(summary),details:not([open]) > :not(summary) *')
          && el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
      if (event.shiftKey) controls.reverse();
      const direction = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
      const focused = document.activeElement;
      const next = controls.find(el => focused && (focused.compareDocumentPosition(el) & direction));
      event.preventDefault();
      (next || controls[0] || dialog).focus();
    }
    dialog.addEventListener('keydown', trap);
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      dialog.removeEventListener('keydown', trap);
      dialog.close();
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [ref]);
}
