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
              onClick={() => run(onBulkAdd)}
              class="flex items-center gap-2.5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 shadow-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition"
            >
              <span>Bulk Add Donations</span>
              <span class="w-7 h-7 rounded-full bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
                <IconList class="w-3.5 h-3.5" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => run(onAddCharity)}
              class="flex items-center gap-2.5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 shadow-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition"
            >
              <span>Add Charity</span>
              <span class="w-7 h-7 rounded-full bg-sky-50 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 flex items-center justify-center">
                <IconCharities class="w-3.5 h-3.5" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => run(onAddCash)}
              class="flex items-center gap-2.5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 shadow-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition"
            >
              <span>Add Cash Gift</span>
              <span class="w-7 h-7 rounded-full bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
                <IconDonations class="w-3.5 h-3.5" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => run(onAddGoods)}
              class="flex items-center gap-2.5 rounded-full bg-emerald-600 hover:bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white shadow-lg transition"
            >
              <span>Add Goods (Guide)</span>
              <span class="w-7 h-7 rounded-full bg-white/20 text-white flex items-center justify-center">
                <IconBasket class="w-3.5 h-3.5" />
              </span>
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={open ? 'Close quick actions' : 'Quick actions'}
          class="w-14 h-14 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg shadow-emerald-600/30 flex items-center justify-center transition-transform active:scale-95"
        >
          {open ? <IconClose class="w-6 h-6" /> : <IconPlus class="w-6 h-6" />}
        </button>
      </div>
    </>
  );
}
