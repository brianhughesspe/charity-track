import type { DonationRecord } from '../../shared/types';
import { useScrollLock } from '../hooks';
import { formatCurrency, formatDisplayDate } from '../state';
import { ui } from '../ui';
import { IconClose, IconTrash } from './Icons';

interface ConfirmDeleteModalProps {
  donation: DonationRecord;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDeleteModal({
  donation,
  deleting,
  onCancel,
  onConfirm,
}: ConfirmDeleteModalProps) {
  useScrollLock(true);
  const title =
    donation.type === 'goods'
      ? donation.itemName
      : `${donation.paymentType || 'Cash'} Donation`;

  return (
    <div class={ui.modalBackdropDialog} role="dialog" aria-modal="true" aria-labelledby="delete-modal-title">
      <div class={`${ui.modalPanelDialog} max-w-md`}>
        <div class={ui.modalHeader}>
          <h2 id="delete-modal-title" class="text-base font-bold text-slate-900 dark:text-slate-100">
            Delete Donation?
          </h2>
          <button type="button" onClick={onCancel} aria-label="Close" class={ui.btnGhost}>
            <IconClose />
          </button>
        </div>

        <div class={`${ui.modalBody} space-y-4`}>
          <p class="text-sm text-slate-600 dark:text-slate-300">
            This will permanently remove this donation from your records (and trash any attached
            receipt file).
          </p>

          <div class={`${ui.surfaceSubtle} p-3.5 space-y-1`}>
            <div class="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</div>
            <div class="text-xs text-slate-500 dark:text-slate-400">
              {formatDisplayDate(donation.donationDate)} ·{' '}
              <strong class="text-slate-800 dark:text-slate-200 tabular-nums">
                {formatCurrency(donation.totalValue)}
              </strong>
            </div>
          </div>
        </div>

        <div class={`${ui.modalFooter} flex justify-end gap-2`}>
          <button type="button" disabled={deleting} onClick={onCancel} class={ui.btnSecondary}>
            Cancel
          </button>
          <button type="button" disabled={deleting} onClick={onConfirm} class={ui.btnDanger}>
            <IconTrash class="w-4 h-4" />
            {deleting ? 'Deleting…' : 'Delete Donation'}
          </button>
        </div>
      </div>
    </div>
  );
}
