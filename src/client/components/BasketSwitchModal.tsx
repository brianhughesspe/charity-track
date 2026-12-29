import { useScrollLock } from '../hooks';
import { ui } from '../ui';
import { IconClose } from './Icons';

interface BasketSwitchModalProps {
  currentSummary: string;
  nextTitle: string;
  switchLabel: string;
  onSwitch: () => void;
  onCheckoutCurrent: () => void;
  onCancel: () => void;
}

export function BasketSwitchModal({
  currentSummary,
  nextTitle,
  switchLabel,
  onSwitch,
  onCheckoutCurrent,
  onCancel,
}: BasketSwitchModalProps) {
  useScrollLock(true);

  return (
    <div
      class={ui.modalBackdropDialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="basket-switch-title"
    >
      <div class={`${ui.modalPanelDialog} max-w-lg`}>
        <div class={ui.modalHeader}>
          <h2
            id="basket-switch-title"
            class="text-base font-bold text-slate-900 dark:text-slate-100"
          >
            Basket Already Has Items
          </h2>
          <button type="button" onClick={onCancel} aria-label="Close" class={ui.btnGhost}>
            <IconClose />
          </button>
        </div>

        <div class="p-4 sm:p-5 space-y-3 text-sm text-slate-700 dark:text-slate-300">
          <p>{currentSummary}</p>
          <p class={`text-xs ${ui.textMuted}`}>{nextTitle}</p>
        </div>

        <div class={`${ui.modalFooter} flex flex-col sm:flex-row sm:flex-wrap sm:justify-end gap-2`}>
          <button type="button" onClick={onCancel} class={ui.btnSecondary}>
            Cancel
          </button>
          <button type="button" onClick={onCheckoutCurrent} class={ui.btnSecondary}>
            Review Current Basket
          </button>
          <button type="button" onClick={onSwitch} class={ui.btnPrimary}>
            {switchLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
