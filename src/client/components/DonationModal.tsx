import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  CatalogItem,
  CharityRecord,
  DonationInput,
  GoodsQuality,
  PaymentType,
} from '../../shared/types';
import {
  buildCatalogMatchIndex,
  findCatalogMatchForDonation,
  formatCatalogDisplayCategory,
  searchCatalogItems,
} from '../../shared/catalogTree';
import {
  formatReceiptRefs,
  MAX_RECEIPTS_PER_DONATION,
  parseReceiptRefs,
} from '../../shared/receiptRef';
import { round2 } from '../../shared/validation';
import { formatCurrencyValue, parseCurrencyDraft } from '../currency';
import { deriveQualityForCatalogFmv } from '../guideBasket';
import { useScrollLock } from '../hooks';
import {
  formatCurrency,
  formatDisplayDate,
  resetForSaveAndAddAnother,
  type DonationFormState,
} from '../state';
import { ui } from '../ui';
import { CatalogExplorer } from './CatalogExplorer';
import { CurrencyInput } from './CurrencyInput';
import { IconClose } from './Icons';
import { ReceiptField } from './ReceiptField';

interface DonationModalProps {
  mode: 'add-cash' | 'edit';
  token: string;
  initialForm: DonationFormState;
  charities: CharityRecord[];
  catalog: CatalogItem[];
  charityName?: string;
  onClose: () => void;
  onSubmitDonation: (payload: DonationInput, keepOpen: boolean) => Promise<void>;
  onRequestNewCharity: () => void;
  onEditFullBasket?: () => void;
}

const PAYMENT_TYPES: PaymentType[] = ['Cash', 'Card', 'Check', 'DAF', 'Payroll', 'Other'];

export function DonationModal({
  mode,
  token,
  initialForm,
  charities,
  catalog,
  charityName,
  onClose,
  onSubmitDonation,
  onRequestNewCharity,
  onEditFullBasket,
}: DonationModalProps) {
  useScrollLock(true);
  const [selectedCatalogItem, setSelectedCatalogItem] = useState<CatalogItem | null>(() =>
    findCatalogMatchForDonation(buildCatalogMatchIndex(catalog), {
      itemName: initialForm.itemName,
      category: initialForm.category,
      unitFmv: parseCurrencyDraft(initialForm.unitFmv),
      isCustom: initialForm.isCustomItem,
    })
  );
  const [form, setForm] = useState<DonationFormState>(() => ({
    ...initialForm,
    category: selectedCatalogItem
      ? formatCatalogDisplayCategory(selectedCatalogItem)
      : initialForm.category,
    unitFmv:
      initialForm.unitFmv !== ''
        ? formatCurrencyValue(parseCurrencyDraft(initialForm.unitFmv))
        : '',
    amount:
      initialForm.amount !== ''
        ? formatCurrencyValue(parseCurrencyDraft(initialForm.amount))
        : '',
  }));
  const [typeaheadOpen, setTypeaheadOpen] = useState(false);
  const [showCategories, setShowCategories] = useState(false);
  const [pendingReceiptText, setPendingReceiptText] = useState('');
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState('');

  // Sync newly created charity selected from CharityModal without clobbering manual dropdown changes
  const prevInitialCharityIdRef = useRef(initialForm.charityId);
  useEffect(() => {
    const prevPropId = prevInitialCharityIdRef.current;
    prevInitialCharityIdRef.current = initialForm.charityId;
    if (initialForm.charityId !== prevPropId) {
      setForm((prev) =>
        !prev.charityId || prev.charityId === prevPropId
          ? { ...prev, charityId: initialForm.charityId }
          : prev
      );
    }
  }, [initialForm.charityId]);

  const activeCharities = charities.filter((c) => !c.archived || c.charityId === form.charityId);
  const isGoodsEdit = mode === 'edit' && form.type === 'goods';

  const typeaheadMatches = useMemo(() => {
    if (!isGoodsEdit || !typeaheadOpen) return [];
    const q = form.itemName.trim();
    if (!q) return [];
    return searchCatalogItems(catalog, q, 12);
  }, [isGoodsEdit, typeaheadOpen, form.itemName, catalog]);

  const handleSelectCatalog = (item: CatalogItem) => {
    setSelectedCatalogItem(item);
    const quality: GoodsQuality = form.quality === 'Medium' ? 'Medium' : 'High';
    const fmv = quality === 'Medium' ? item.effectiveMedium : item.effectiveHigh;
    setForm((prev) => ({
      ...prev,
      itemName: item.item,
      category: formatCatalogDisplayCategory(item),
      quality,
      unitFmv: formatCurrencyValue(fmv),
      isCustomItem: false,
    }));
    setTypeaheadOpen(false);
    setShowCategories(false);
  };

  const handleConditionPick = (cond: 'High' | 'Medium') => {
    if (!selectedCatalogItem) return;
    const fmv =
      cond === 'Medium' ? selectedCatalogItem.effectiveMedium : selectedCatalogItem.effectiveHigh;
    setForm((prev) => ({
      ...prev,
      quality: cond,
      unitFmv: formatCurrencyValue(fmv),
    }));
  };

  const handleGoodsFmvChange = (nextStr: string) => {
    const parsed = parseCurrencyDraft(nextStr);
    const nextQuality =
      parsed !== null ? deriveQualityForCatalogFmv(selectedCatalogItem, parsed) : 'Custom';
    setForm((prev) => ({
      ...prev,
      unitFmv: nextStr,
      quality: nextQuality,
    }));
  };

  const numericFmv = parseCurrencyDraft(form.unitFmv) ?? 0;
  const numericAmount = parseCurrencyDraft(form.amount) ?? 0;
  const activeQuality = selectedCatalogItem
    ? deriveQualityForCatalogFmv(selectedCatalogItem, numericFmv)
    : 'Custom';

  const liveTotal = isGoodsEdit
    ? round2((Number(form.quantity) || 0) * numericFmv)
    : round2(numericAmount);

  const submit = async (addAnother: boolean) => {
    if (submittingRef.current) return;
    setError('');
    let effectiveReceiptRef = form.receiptRef;
    if (!isGoodsEdit && pendingReceiptText.trim()) {
      const existingRaw = parseReceiptRefs(form.receiptRef).map((r) => r.raw);
      const pendingLines = pendingReceiptText
        .split(/\r\n|\r|\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const merged = [...existingRaw];
      for (const line of pendingLines) {
        if (!merged.includes(line)) merged.push(line);
      }
      if (merged.length > MAX_RECEIPTS_PER_DONATION) {
        setError(`You can attach up to ${MAX_RECEIPTS_PER_DONATION} receipts per donation.`);
        return;
      }
      effectiveReceiptRef = formatReceiptRefs(merged);
      setForm((prev) => ({ ...prev, receiptRef: effectiveReceiptRef }));
      setPendingReceiptText('');
    }
    submittingRef.current = true;
    setSaving(true);
    try {
      const payload: DonationInput = isGoodsEdit
        ? {
            ...(form.donationId ? { donationId: form.donationId } : {}),
            ...(form.expectedUpdatedAt ? { expectedUpdatedAt: form.expectedUpdatedAt } : {}),
            ...(form.batchId !== undefined ? { batchId: form.batchId } : {}),
            charityId: form.charityId,
            donationDate: form.donationDate,
            type: 'goods',
            itemName: form.itemName,
            category: form.category,
            quality: activeQuality,
            quantity: form.quantity,
            unitFmv: form.unitFmv,
            receiptRef: form.receiptRef,
            notes: form.notes,
            isCustomItem: form.isCustomItem,
          }
        : {
            ...(form.donationId ? { donationId: form.donationId } : {}),
            ...(form.expectedUpdatedAt ? { expectedUpdatedAt: form.expectedUpdatedAt } : {}),
            charityId: form.charityId,
            donationDate: form.donationDate,
            type: 'cash',
            paymentType: form.paymentType,
            amount: form.amount,
            receiptRef: effectiveReceiptRef,
            notes: form.notes,
          };

      await onSubmitDonation(payload, addAnother);
      if (addAnother) {
        setForm((prev) => resetForSaveAndAddAnother(prev));
        setPendingReceiptText('');
        submittingRef.current = false;
      }
    } catch (err) {
      submittingRef.current = false;
      setError(err instanceof Error ? err.message : 'Could not save donation.');
    } finally {
      setSaving(false);
    }
  };

  const title =
    mode === 'add-cash'
      ? 'Add Cash Donation'
      : isGoodsEdit
        ? 'Edit Item'
        : 'Edit Cash Donation';

  return (
    <div class={ui.modalBackdrop} role="dialog" aria-modal="true" aria-labelledby="donation-modal-title">
      <div class={`${ui.modalPanel} max-w-2xl`}>
        <div class={ui.modalHeader}>
          <h2 id="donation-modal-title" class="text-base font-bold text-slate-900 dark:text-slate-100">
            {title}
          </h2>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close"
            class={ui.btnGhost}
          >
            <IconClose />
          </button>
        </div>

        <div class={`${ui.modalBody} space-y-5`}>
          {error && <div class={ui.alertError}>{error}</div>}

          {isGoodsEdit ? (
            <div class="space-y-4">
              {/* Quiet read-only Drop-Off header with jump to unified Basket edit */}
              <div class={`${ui.surfaceSubtle} px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2`}>
                <div class="text-xs text-slate-600 dark:text-slate-300">
                  <span class={ui.textMuted}>Drop-Off: </span>
                  <strong class="text-slate-900 dark:text-slate-100">
                    {charityName ||
                      charities.find((c) => c.charityId === form.charityId)?.name ||
                      'Charity'}
                  </strong>{' '}
                  · {formatDisplayDate(form.donationDate)}
                </div>
                {onEditFullBasket && (
                  <button
                    type="button"
                    onClick={onEditFullBasket}
                    class="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline shrink-0"
                  >
                    Edit full basket →
                  </button>
                )}
              </div>

              {/* Item Description with live Valuation Guide typeahead + category-tree-only browse */}
              <div>
                <div class="flex items-center justify-between mb-1">
                  <label class="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Item Description *
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowCategories((v) => !v)}
                    class="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                  >
                    {showCategories ? 'Hide categories' : 'Browse categories'}
                  </button>
                </div>

                <div class="relative">
                  <input
                    type="text"
                    value={form.itemName}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setTypeaheadOpen(false);
                    }}
                    onInput={(e) => {
                      setSelectedCatalogItem(null);
                      setTypeaheadOpen(true);
                      setForm((prev) => ({
                        ...prev,
                        itemName: (e.target as HTMLInputElement).value,
                        category: '',
                        isCustomItem: true,
                      }));
                    }}
                    placeholder="Type to search Valuation Guide or enter a custom item…"
                    class={`${ui.input} pr-9`}
                  />
                  {form.itemName && (
                    <button
                      type="button"
                      aria-label="Clear item description"
                      onClick={() => {
                        setSelectedCatalogItem(null);
                        setTypeaheadOpen(false);
                        setForm((prev) => ({
                          ...prev,
                          itemName: '',
                          category: '',
                          isCustomItem: true,
                        }));
                      }}
                      class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
                    >
                      <IconClose class="w-4 h-4" />
                    </button>
                  )}
                </div>

                {typeaheadMatches.length > 0 && (
                  <div
                    class={`mt-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ${ui.divider} max-h-56 overflow-y-auto overscroll-contain shadow-sm`}
                  >
                    {typeaheadMatches.map((item) => (
                      <button
                        key={item.rowIndex}
                        type="button"
                        onClick={() => handleSelectCatalog(item)}
                        class="w-full text-left flex items-center justify-between gap-3 px-3.5 py-2 hover:bg-emerald-50/60 dark:hover:bg-emerald-950/40 transition"
                      >
                        <div class="min-w-0">
                          <div class="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.item}
                          </div>
                          <div class={`text-[11px] ${ui.textMuted} truncate`}>
                            {formatCatalogDisplayCategory(item)}
                          </div>
                        </div>
                        <div class="text-right tabular-nums shrink-0">
                          <div class={`text-xs font-semibold ${ui.textAccent}`}>
                            Hi {formatCurrency(item.effectiveHigh)}
                          </div>
                          <div class={`text-[11px] ${ui.textMuted}`}>
                            Med {formatCurrency(item.effectiveMedium)}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {selectedCatalogItem ? (
                  <p class={`text-[11px] ${ui.textAccent} mt-1 font-medium`}>
                    Matched Valuation Guide: {formatCatalogDisplayCategory(selectedCatalogItem)}
                  </p>
                ) : (
                  form.isCustomItem &&
                  form.itemName.trim() && (
                    <p class={`text-[11px] ${ui.textMuted} mt-1`}>
                      Custom item — pick a suggestion above to auto-fill FMV, or keep your custom
                      description.
                    </p>
                  )
                )}
              </div>

              {showCategories && (
                <div class={`${ui.surfaceSubtle} p-3`}>
                  <CatalogExplorer
                    items={catalog}
                    mode="picker"
                    actionLabel="Select"
                    compact
                    hideSearch
                    onSelectItem={handleSelectCatalog}
                  />
                </div>
              )}

              {/* 2-pill High | Medium for catalog items only; Unit FMV always editable */}
              {selectedCatalogItem && (
                <div>
                  <div class="flex items-center justify-between mb-1">
                    <label class="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Condition
                    </label>
                    {activeQuality === 'Custom' ? (
                      <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800">
                        Custom price
                      </span>
                    ) : (
                      <span class={`text-[11px] ${ui.textMuted}`}>Guide FMV active</span>
                    )}
                  </div>
                  <div class="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleConditionPick('High')}
                      class={`py-2 rounded-xl text-xs font-semibold border transition ${
                        activeQuality === 'High'
                          ? 'bg-emerald-50 dark:bg-emerald-950/70 border-emerald-500 text-emerald-800 dark:text-emerald-300'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      High ({formatCurrency(selectedCatalogItem.effectiveHigh)})
                    </button>
                    <button
                      type="button"
                      onClick={() => handleConditionPick('Medium')}
                      class={`py-2 rounded-xl text-xs font-semibold border transition ${
                        activeQuality === 'Medium'
                          ? 'bg-emerald-50 dark:bg-emerald-950/70 border-emerald-500 text-emerald-800 dark:text-emerald-300'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      Medium ({formatCurrency(selectedCatalogItem.effectiveMedium)})
                    </button>
                  </div>
                </div>
              )}

              <div class="grid grid-cols-2 gap-3">
                <div>
                  <label class={ui.label}>Quantity *</label>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    step={1}
                    value={form.quantity}
                    onInput={(e) =>
                      setForm((prev) => ({ ...prev, quantity: (e.target as HTMLInputElement).value }))
                    }
                    class={`${ui.input} tabular-nums`}
                  />
                </div>

                <div>
                  <label class={ui.label}>Unit FMV *</label>
                  <CurrencyInput
                    value={form.unitFmv}
                    onValueChange={handleGoodsFmvChange}
                    ariaLabel="Unit FMV"
                  />
                </div>
              </div>

              <div>
                <label class={ui.label}>Item Note (optional)</label>
                <input
                  type="text"
                  value={form.notes}
                  onInput={(e) =>
                    setForm((prev) => ({ ...prev, notes: (e.target as HTMLInputElement).value }))
                  }
                  class={ui.input}
                />
              </div>
            </div>
          ) : (
            /* Add Cash or Edit Cash */
            <div class="space-y-4">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div class="flex items-center justify-between mb-1">
                    <label class="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Charity *
                    </label>
                    <button
                      type="button"
                      onClick={onRequestNewCharity}
                      class="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      + New Charity
                    </button>
                  </div>
                  <select
                    value={form.charityId}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        charityId: (e.target as HTMLSelectElement).value,
                      }))
                    }
                    class={`${ui.select} w-full`}
                  >
                    <option value="">Select a charity…</option>
                    {activeCharities.map((c) => (
                      <option key={c.charityId} value={c.charityId}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label class={ui.label}>Donation Date *</label>
                  <input
                    type="date"
                    value={form.donationDate}
                    onInput={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        donationDate: (e.target as HTMLInputElement).value,
                      }))
                    }
                    class={ui.input}
                  />
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class={ui.label}>Amount *</label>
                  <CurrencyInput
                    value={form.amount}
                    onValueChange={(next) => setForm((prev) => ({ ...prev, amount: next }))}
                    placeholder="150.00"
                    ariaLabel="Cash donation amount"
                  />
                </div>

                <div>
                  <label class={ui.label}>Payment Type</label>
                  <select
                    value={form.paymentType}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        paymentType: (e.target as HTMLSelectElement).value as PaymentType,
                      }))
                    }
                    class={`${ui.select} w-full`}
                  >
                    {PAYMENT_TYPES.map((pt) => (
                      <option key={pt} value={pt}>
                        {pt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <ReceiptField
                token={token}
                value={form.receiptRef}
                onChange={(nextRef) => setForm((prev) => ({ ...prev, receiptRef: nextRef }))}
                onError={setError}
                manualText={pendingReceiptText}
                onManualTextChange={setPendingReceiptText}
              />

              <div>
                <label class={ui.label}>Notes (optional)</label>
                <input
                  type="text"
                  value={form.notes}
                  onInput={(e) =>
                    setForm((prev) => ({ ...prev, notes: (e.target as HTMLInputElement).value }))
                  }
                  class={ui.input}
                />
              </div>
            </div>
          )}
        </div>

        <div class={`${ui.modalFooter} flex flex-wrap items-center justify-between gap-3`}>
          <div>
            <span class={`text-xs ${ui.textMuted}`}>Total Value: </span>
            <span class={`text-base font-bold ${ui.textAccent} tabular-nums`}>
              {formatCurrency(liveTotal)}
            </span>
          </div>
          <div class="flex flex-wrap items-center justify-end gap-2">
            <button type="button" disabled={saving} onClick={onClose} class={ui.btnSecondary}>
              Cancel
            </button>
            {mode === 'add-cash' && (
              <button
                type="button"
                disabled={saving}
                onClick={() => submit(true)}
                class="rounded-xl border border-emerald-600 dark:border-emerald-500 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 disabled:opacity-60 px-3.5 py-2 text-sm font-semibold transition"
              >
                Save & Add Another
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={() => submit(false)}
              class={ui.btnPrimary}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
