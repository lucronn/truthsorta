import { useEffect, type RefObject } from 'react';

/** Native modality plus explicit tab wrapping, including the browser chrome boundary. */
export function useModal(ref: RefObject<HTMLDialogElement | null>) {
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement as HTMLElement;
    const overflow = document.body.style.overflow;
    function trap(event: KeyboardEvent) {
      if (event.key !== 'Tab') return;
      const controls = [...dialog.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input,select,textarea,summary,[tabindex="0"]')].filter(el => !!el.getClientRects().length);
      const first = controls[0], last = controls.at(-1);
      if (!first) { event.preventDefault(); return; }
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    dialog.addEventListener('keydown', trap);
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    return () => { dialog.removeEventListener('keydown', trap); dialog.close(); document.body.style.overflow = overflow; previous?.focus(); };
  }, [ref]);
}
