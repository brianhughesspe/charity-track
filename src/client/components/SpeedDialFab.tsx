import { useEffect, useState } from 'preact/hooks';
import {
  IconBasket,
  IconCharities,
  IconClose,
  IconDonations,
  IconList,
  IconPlus,
} from './Icons';

interface SpeedDialFabProps {
  hidden?: boolean;
  onAddGoods: () => void;
  onAddCash: () => void;
  onAddCharity: () => void;
  onBulkAdd: () => void;
}

export function SpeedDialFab({
  hidden = false,
  onAddGoods,
  onAddCash,
  onAddCharity,
  onBulkAdd,
}: SpeedDialFabProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (hidden) setOpen(false);
  }, [hidden]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (hidden) return null;

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <>
      {open && (
        <div
          class="fixed inset-0 z-30 bg-slate-950/35"
          onClick={() => setOpen(false)}
          aria-hidden="true"
        />
      )}

      <div class="fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] sm:bottom-6 sm:right-6 z-40 flex flex-col items-end gap-2.5">
        {open && (
          <div class="flex flex-col items-end gap-2 mb-1">
            <button
              type="button"
              onClick={() => run(onAddCharity)}
              class="flex items-center gap-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-right shadow-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition"
            >
              <div>
                <div class="text-xs font-bold text-slate-900 dark:text-slate-100">Add a Charity</div>
                <div class="text-[11px] text-slate-500 dark:text-slate-400">
                  Save a new organization
                </div>
              </div>
              <span class="w-8 h-8 rounded-full bg-sky-50 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
                <IconCharities class="w-4 h-4" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => run(onBulkAdd)}
              class="flex items-center gap-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-right shadow-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition"
            >
              <div>
                <div class="text-xs font-bold text-slate-900 dark:text-slate-100">Paste a List</div>
                <div class="text-[11px] text-slate-500 dark:text-slate-400">
                  Add multiple items at once
                </div>
              </div>
              <span class="w-8 h-8 rounded-full bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                <IconList class="w-4 h-4" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => run(onAddCash)}
              class="flex items-center gap-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-right shadow-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition"
            >
              <div>
                <div class="text-xs font-bold text-slate-900 dark:text-slate-100">Donate Cash</div>
                <div class="text-[11px] text-slate-500 dark:text-slate-400">
                  Check, card, or cash gift
                </div>
              </div>
              <span class="w-8 h-8 rounded-full bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                <IconDonations class="w-4 h-4" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => run(onAddGoods)}
              class="flex items-center gap-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2.5 text-right text-white shadow-lg transition"
            >
              <div>
                <div class="text-xs font-bold text-white">Donate Items</div>
                <div class="text-[11px] text-emerald-100">
                  Clothes, furniture &amp; household goods
                </div>
              </div>
              <span class="w-8 h-8 rounded-full bg-white/20 text-white flex items-center justify-center shrink-0">
                <IconBasket class="w-4 h-4" />
              </span>
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={open ? 'Close donate menu' : 'Donate'}
          class="inline-flex items-center gap-2 h-12 px-4 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-lg shadow-emerald-600/30 transition-transform active:scale-95"
        >
          {open ? (
            <>
              <IconClose class="w-5 h-5" />
              <span>Close</span>
            </>
          ) : (
            <>
              <IconPlus class="w-5 h-5" />
              <span>Donate</span>
            </>
          )}
        </button>
      </div>
    </>
  );
}
