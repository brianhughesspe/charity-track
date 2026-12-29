import { useEffect, useRef } from 'preact/hooks';
import type { DonationRecord } from '../../shared/types';
import { round2 } from '../../shared/validation';
import { useScrollLock } from '../hooks';
import { formatCurrency, formatDisplayDate } from '../state';
import { ui } from '../ui';
import { IconClose, IconTrash } from './Icons';

export interface DeleteBasketTarget {
  charityName: string;
  donationDate: string;
  rows: DonationRecord[];
  basketKey: string;
  batchId: string;
}

interface ConfirmDeleteModalProps {
  donation?: DonationRecord | null;
  basketTarget?: DeleteBasketTarget | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDeleteModal({
  donation,
  basketTarget,
  onCancel,
  onConfirm,
}: ConfirmDeleteModalProps) {
  const isOpen = Boolean(donation || basketTarget);
  const confirmedRef = useRef(false);
  useScrollLock(isOpen);

  useEffect(() => {
    confirmedRef.current = false;
  }, [donation, basketTarget]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onCancel]);

  const handleConfirm = () => {
    if (confirmedRef.current) return;
    confirmedRef.current = true;
    onConfirm();
  };

  if (!isOpen) return null;

  const isBasket = Boolean(basketTarget);
  const heading = isBasket ? 'Delete Drop-Off?' : 'Delete Donation?';
  const confirmLabel = isBasket ? 'Delete Drop-Off' : 'Delete Donation';

  const basketTotalQty = basketTarget
    ? basketTarget.rows.reduce((sum, r) => sum + (r.quantity ?? 1), 0)
    : 0;
  const basketTotalValue = basketTarget
    ? round2(basketTarget.rows.reduce((sum, r) => sum + r.totalValue, 0))
    : 0;

  const title = basketTarget
    ? `${basketTarget.charityName} (${basketTotalQty} item${basketTotalQty === 1 ? '' : 's'})`
    : donation!.type === 'goods'
      ? donation!.itemName
      : `${donation!.paymentType || 'Cash'} Donation`;

  const displayDate = basketTarget ? basketTarget.donationDate : donation!.donationDate;
  const displayValue = basketTarget ? basketTotalValue : donation!.totalValue;

  return (
    <div
      class={ui.modalBackdropDialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div class={`${ui.modalPanelDialog} max-w-md`}>
        <div class={ui.modalHeader}>
          <h2 id="delete-modal-title" class="text-base font-bold text-slate-900 dark:text-slate-100">
            {heading}
          </h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            class={ui.btnGhost}
          >
            <IconClose />
          </button>
        </div>

        <div class={`${ui.modalBody} space-y-4`}>
          <p class="text-sm text-slate-600 dark:text-slate-300">
            {isBasket
              ? `This will permanently remove all ${basketTarget!.rows.length} line${basketTarget!.rows.length === 1 ? '' : 's'} (${basketTotalQty} item${basketTotalQty === 1 ? '' : 's'}) in this drop-off and trash any attached receipt files not used elsewhere.`
              : 'This will permanently remove this donation from your records (and trash any attached receipt file).'}
          </p>

          <div class={`${ui.surfaceSubtle} p-3.5 space-y-1`}>
            <div class="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</div>
            <div class="text-xs text-slate-500 dark:text-slate-400">
              {formatDisplayDate(displayDate)} ·{' '}
              <strong class="text-slate-800 dark:text-slate-200 tabular-nums">
                {formatCurrency(displayValue)}
              </strong>
            </div>
          </div>
        </div>

        <div class={`${ui.modalFooter} flex justify-end gap-2`}>
          <button type="button" onClick={onCancel} class={ui.btnSecondary}>
            Cancel
          </button>
          <button type="button" onClick={handleConfirm} class={ui.btnDanger}>
            <IconTrash class="w-4 h-4" />
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
