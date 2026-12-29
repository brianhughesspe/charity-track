import { useEffect } from 'preact/hooks';

/**
 * Locks background document scrolling while a modal is mounted so touch/wheel
 * scrolling inside modals never bleeds into the page underneath.
 */
export function useScrollLock(active = true): void {
  useEffect(() => {
    if (!active || typeof document === 'undefined') return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [active]);
}
