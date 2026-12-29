import { useEffect } from 'preact/hooks';
import { useScrollLock } from '../hooks';
import { ui } from '../ui';
import { IconBasket, IconClose, IconDonations, IconList } from './Icons';

interface LogDonationModalProps {
  onClose: () => void;
  onChooseGoods: () => void;
  onChooseCash: () => void;
  onChooseBulk: () => void;
}

export function LogDonationModal({
  onClose,
  onChooseGoods,
  onChooseCash,
  onChooseBulk,
}: LogDonationModalProps) {
  useScrollLock(true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      class={ui.modalBackdropDialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="log-donation-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div class={`${ui.modalPanelDialog} max-w-md`}>
        <div class={ui.modalHeader}>
          <h2
            id="log-donation-modal-title"
            class="text-base font-bold text-slate-900 dark:text-slate-100"
          >
            Log a Donation
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" class={ui.btnGhost}>
            <IconClose />
          </button>
        </div>

        <div class={`${ui.modalBody} space-y-3`}>
          <p class="text-sm text-slate-600 dark:text-slate-300">
            What kind of donation are you logging?
          </p>

          <button
            type="button"
            onClick={onChooseGoods}
            class="w-full flex items-center gap-3.5 rounded-2xl border-2 border-emerald-500/80 dark:border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/50 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/80 px-4 py-3.5 text-left transition"
          >
            <span class="w-11 h-11 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <IconBasket class="w-5 h-5" />
            </span>
            <span class="min-w-0">
              <span class="block text-sm font-bold text-slate-900 dark:text-slate-100">
                Donate Items
              </span>
              <span class="block text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Clothes, furniture &amp; household goods using the Valuation Guide
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={onChooseCash}
            class="w-full flex items-center gap-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 hover:border-emerald-400 dark:hover:border-emerald-600 hover:bg-slate-50 dark:hover:bg-slate-800 px-4 py-3.5 text-left transition"
          >
            <span class="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <IconDonations class="w-5 h-5" />
            </span>
            <span class="min-w-0">
              <span class="block text-sm font-bold text-slate-900 dark:text-slate-100">
                Donate Cash
              </span>
              <span class="block text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Cash, check, card, or donor-advised fund contribution
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={onChooseBulk}
            class="w-full flex items-center gap-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 hover:border-emerald-400 dark:hover:border-emerald-600 hover:bg-slate-50 dark:hover:bg-slate-800 px-4 py-3.5 text-left transition"
          >
            <span class="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <IconList class="w-5 h-5" />
            </span>
            <span class="min-w-0">
              <span class="block text-sm font-bold text-slate-900 dark:text-slate-100">
                Paste a List
              </span>
              <span class="block text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Add multiple items at once
              </span>
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
