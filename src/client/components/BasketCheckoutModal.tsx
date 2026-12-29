import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { CatalogItem, CharityRecord, DonationInput } from '../../shared/types';
import { formatCatalogDisplayCategory, searchCatalogItems } from '../../shared/catalogTree';
import { formatReceiptRefs, MAX_RECEIPTS_PER_DONATION, parseReceiptRefs } from '../../shared/receiptRef';
import { round2, validateDonationInput } from '../../shared/validation';
import { formatCurrencyValue, parseCurrencyDraft } from '../currency';
import {
  buildBasketSyncPayload,
  computeBasketTotals,
  deriveQualityForCatalogFmv,
  generateClientBatchId,
  removeBasketLine,
  replaceBasketLineCatalogItem,
  replaceBasketLineCustomName,
  setBasketLineCondition,
  setBasketLineFmv,
  setBasketLineNotes,
  stepCheckoutItemQty,
  type BasketItem,
  type BasketState,
} from '../guideBasket';
import { useScrollLock } from '../hooks';
import { formatCurrency } from '../state';
import { ui } from '../ui';
import { CatalogExplorer } from './CatalogExplorer';
import { CurrencyInput } from './CurrencyInput';
import { IconBasket, IconClose, IconEdit, IconList, IconPlus, IconTrash } from './Icons';
import { ReceiptField } from './ReceiptField';

interface BasketCheckoutModalProps {
  token: string;
  basket: BasketState;
  charities: CharityRecord[];
  catalog: CatalogItem[];
  pendingReceiptText: string;
  onPendingReceiptTextChange: (next: string) => void;
  onUpdateBasket: (updater: (prev: BasketState) => BasketState) => void;
  onClose: () => void;
  onKeepBrowsing: () => void;
  onPasteList: () => void;
  onRequestNewCharity: () => void;
  onSyncBasket: (inputs: DonationInput[], deleteIds: string[], batchId: string) => Promise<void>;
}

export function BasketCheckoutModal({
  token,
  basket,
  charities,
  catalog,
  pendingReceiptText,
  onPendingReceiptTextChange,
  onUpdateBasket,
  onClose,
  onKeepBrowsing,
  onPasteList,
  onRequestNewCharity,
  onSyncBasket,
}: BasketCheckoutModalProps) {
  useScrollLock(true);
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDeleteDropOff, setConfirmDeleteDropOff] = useState(false);
  const [addPickerOpen, setAddPickerOpen] = useState(false);
  const addItemsBtnRef = useRef<HTMLButtonElement>(null);
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [itemSearchQuery, setItemSearchQuery] = useState('');
  const [itemShowCategories, setItemShowCategories] = useState(false);
  const itemSearchInputRef = useRef<HTMLInputElement>(null);
  const [fmvDrafts, setFmvDrafts] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const it of basket.items) {
      init[it.lineId] = formatCurrencyValue(it.unitFmv);
    }
    return init;
  });

  // Sync fmvDrafts: populate newly added lines and prune removed lineIds
  useEffect(() => {
    setFmvDrafts((prev) => {
      const activeIds = new Set(basket.items.map((i) => i.lineId));
      let changed = false;
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (activeIds.has(k)) next[k] = v;
        else changed = true;
      }
      for (const it of basket.items) {
        if (next[it.lineId] === undefined) {
          next[it.lineId] = formatCurrencyValue(it.unitFmv);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [basket.items]);

  const isEditing = basket.editingBatchId !== null;
  const activeCharities = charities.filter((c) => !c.archived || c.charityId === basket.charityId);
  const totals = computeBasketTotals(basket.items);

  useEffect(() => {
    if (editingLineId) {
      itemSearchInputRef.current?.focus();
    }
  }, [editingLineId]);

  const itemSearchMatches = useMemo(() => {
    if (!editingLineId) return [];
    const q = itemSearchQuery.trim();
    if (!q) return [];
    return searchCatalogItems(catalog, q, 15);
  }, [editingLineId, itemSearchQuery, catalog]);

  const openItemChanger = (item: BasketItem) => {
    setAddPickerOpen(false);
    setConfirmClear(false);
    setEditingLineId(item.lineId);
    setItemSearchQuery(item.itemName);
    setItemShowCategories(false);
  };

  const closeItemChanger = () => {
    setEditingLineId(null);
    setItemSearchQuery('');
    setItemShowCategories(false);
  };

  const handlePickReplacementItem = (item: BasketItem, picked: CatalogItem) => {
    const nextQuality = item.quality === 'Medium' ? 'Medium' : 'High';
    const nextFmv = nextQuality === 'Medium' ? picked.effectiveMedium : picked.effectiveHigh;
    onUpdateBasket((prev) => replaceBasketLineCatalogItem(prev, item.lineId, picked));
    setFmvDrafts((prev) => ({ ...prev, [item.lineId]: formatCurrencyValue(nextFmv) }));
    closeItemChanger();
  };

  const handleUseCustomName = (item: BasketItem) => {
    const trimmed = itemSearchQuery.trim();
    if (!trimmed) return;
    onUpdateBasket((prev) => replaceBasketLineCustomName(prev, item.lineId, trimmed));
    closeItemChanger();
  };

  const handleSetCond = (lineId: string, cond: 'High' | 'Medium') => {
    const item = basket.items.find((i) => i.lineId === lineId);
    if (!item?.catalogItem) return;
    const nextFmv =
      cond === 'Medium' ? item.catalogItem.effectiveMedium : item.catalogItem.effectiveHigh;
    onUpdateBasket((prev) => setBasketLineCondition(prev, lineId, cond));
    setFmvDrafts((prev) => ({ ...prev, [lineId]: formatCurrencyValue(nextFmv) }));
  };

  const handleFmvInput = (lineId: string, draft: string) => {
    setFmvDrafts((prev) => ({ ...prev, [lineId]: draft }));
    const parsed = parseCurrencyDraft(draft);
    onUpdateBasket((prev) => setBasketLineFmv(prev, lineId, parsed ?? 0));
  };

  const handleClearAll = () => {
    onUpdateBasket((prev) => ({ ...prev, items: [] }));
    setConfirmClear(false);
    closeItemChanger();
  };

  const handleDeleteDropOff = async () => {
    if (submittingRef.current) return;
    if (!basket.editingBatchId || basket.originalDonationIds.length === 0) return;
    setError('');
    setAddPickerOpen(false);
    closeItemChanger();
    submittingRef.current = true;
    setSaving(true);
    try {
      await onSyncBasket([], basket.originalDonationIds, basket.editingBatchId);
    } catch (err) {
      submittingRef.current = false;
      setError(err instanceof Error ? err.message : 'Failed to delete drop-off.');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async () => {
    if (submittingRef.current) return;
    setError('');
    if (!basket.charityId) {
      setError('Please select a charity for this drop-off.');
      return;
    }
    if (!basket.donationDate || !/^\d{4}-\d{2}-\d{2}$/.test(basket.donationDate)) {
      setError('Please choose a valid donation date.');
      return;
    }

    if (totals.activeLineCount === 0) {
      if (isEditing) {
        setError(
          'All items are at 0 quantity. Restore an item, or use "Delete Entire Drop-Off" below.'
        );
      } else {
        setError('Add at least one item with quantity 1 or more before checking out.');
      }
      return;
    }

    // Auto-include any pasted manual receipt text left in the input before hitting Save
    const trimmedPending = pendingReceiptText.trim();
    let effectiveBasket = basket;
    if (trimmedPending) {
      const existingRaw = parseReceiptRefs(basket.receiptRef).map((r) => r.raw);
      const pendingLines = Array.from(
        new Set(
          trimmedPending
            .split(/\r\n|\r|\n/)
            .map((s) => s.trim())
            .filter(Boolean)
        )
      );
      const uniqueNew = pendingLines.filter((l) => !existingRaw.includes(l));
      if (existingRaw.length + uniqueNew.length > MAX_RECEIPTS_PER_DONATION) {
        setError(`At most ${MAX_RECEIPTS_PER_DONATION} receipts may be attached.`);
        return;
      }
      const mergedReceiptRef = formatReceiptRefs([...existingRaw, ...uniqueNew]);
      effectiveBasket = { ...basket, receiptRef: mergedReceiptRef };
      onUpdateBasket((prev) => ({ ...prev, receiptRef: mergedReceiptRef }));
      onPendingReceiptTextChange('');
    }

    const { inputs, deleteIds, batchId } = buildBasketSyncPayload(
      effectiveBasket,
      generateClientBatchId()
    );

    for (let i = 0; i < inputs.length; i++) {
      const check = validateDonationInput(inputs[i]);
      if (!check.valid) {
        setError(`Check "${inputs[i].itemName || `Item ${i + 1}`}": ${check.errors.join(' ')}`);
        return;
      }
    }

    setAddPickerOpen(false);
    closeItemChanger();
    submittingRef.current = true;
    setSaving(true);
    try {
      await onSyncBasket(inputs, deleteIds, batchId);
    } catch (err) {
      submittingRef.current = false;
      setError(err instanceof Error ? err.message : 'Could not save donation basket.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      class={ui.modalBackdrop}
      role="dialog"
      aria-modal="true"
      aria-labelledby="basket-checkout-title"
    >
      <div class={`${ui.modalPanel} max-w-2xl`}>
        <div class={ui.modalHeader}>
          <div class="min-w-0">
            <h2
              id="basket-checkout-title"
              class="text-base font-bold text-slate-900 dark:text-slate-100 truncate"
            >
              {isEditing ? 'Edit Drop-Off Basket' : 'Donation Basket Checkout'}
            </h2>
            <p class={`text-xs ${ui.textMuted}`}>
              {totals.totalQuantity} item{totals.totalQuantity === 1 ? '' : 's'} across{' '}
              {totals.activeLineCount} active line{totals.activeLineCount === 1 ? '' : 's'}
              {totals.zeroLineCount > 0 &&
                ` · ${totals.zeroLineCount} at 0 qty (${isEditing ? 'removes' : 'dropped'} on save)`}
            </p>
          </div>
          <button type="button" disabled={saving} onClick={onClose} aria-label="Close" class={ui.btnGhost}>
            <IconClose />
          </button>
        </div>

        <div class={`${ui.modalBody} space-y-5`}>
          {error && <div class={ui.alertError}>{error}</div>}

          {/* Section 1: Drop-Off Details */}
          <section class="space-y-3">
            <div class={`text-[11px] font-bold uppercase tracking-wider ${ui.textAccent}`}>
              1 · Drop-Off Details
            </div>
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
                  value={basket.charityId}
                  onChange={(e) =>
                    onUpdateBasket((prev) => ({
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
                  value={basket.donationDate}
                  onInput={(e) =>
                    onUpdateBasket((prev) => ({
                      ...prev,
                      donationDate: (e.target as HTMLInputElement).value,
                    }))
                  }
                  class={ui.input}
                />
              </div>
            </div>

            <ReceiptField
              token={token}
              value={basket.receiptRef}
              onChange={(nextRef) => onUpdateBasket((prev) => ({ ...prev, receiptRef: nextRef }))}
              onError={setError}
              manualText={pendingReceiptText}
              onManualTextChange={onPendingReceiptTextChange}
              helperText="Attached to every item in this drop-off. You can add multiple photos or PDFs."
            />
          </section>

          {/* Section 2: Basket Items */}
          <section class="space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class={`text-[11px] font-bold uppercase tracking-wider ${ui.textMuted}`}>
                2 · Basket Items
              </div>
              <div class="flex flex-wrap items-center gap-2">
                {!isEditing && basket.items.length > 0 && (
                  confirmClear ? (
                    <div class="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setConfirmClear(false)}
                        class={`${ui.btnGhost} !text-xs`}
                      >
                        Keep
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleClearAll}
                        class={`${ui.btnGhostDanger} !text-xs font-semibold`}
                      >
                        Confirm Clear
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        setAddPickerOpen(false);
                        closeItemChanger();
                        if (basket.items.length > 1) setConfirmClear(true);
                        else handleClearAll();
                      }}
                      class={ui.btnGhostDanger}
                    >
                      Clear all
                    </button>
                  )
                )}
                <button
                  ref={addItemsBtnRef}
                  type="button"
                  disabled={saving}
                  aria-expanded={addPickerOpen}
                  aria-controls={addPickerOpen ? 'basket-add-items-chooser' : undefined}
                  onClick={() => {
                    setConfirmClear(false);
                    closeItemChanger();
                    setAddPickerOpen((v) => !v);
                  }}
                  class="inline-flex items-center gap-1 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 px-2.5 py-1 text-xs font-semibold transition disabled:opacity-50"
                >
                  <IconPlus class="w-3.5 h-3.5" />
                  <span>Add Items</span>
                </button>
              </div>
            </div>

            {addPickerOpen && (
              <div id="basket-add-items-chooser" class={`${ui.surfaceSubtle} p-3 space-y-2.5`}>
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    How would you like to add items?
                  </span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      setAddPickerOpen(false);
                      addItemsBtnRef.current?.focus();
                    }}
                    aria-label="Close add items options"
                    class="p-1.5 -m-1 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition disabled:opacity-50"
                  >
                    <IconClose class="w-3.5 h-3.5" />
                  </button>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      setAddPickerOpen(false);
                      onKeepBrowsing();
                    }}
                    class="w-full flex items-center gap-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 hover:border-emerald-400 dark:hover:border-emerald-600 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/40 px-3 py-2.5 text-left transition disabled:opacity-50"
                  >
                    <span class="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      <IconBasket class="w-4 h-4" />
                    </span>
                    <span class="min-w-0">
                      <span class="block text-xs font-bold text-slate-900 dark:text-slate-100">
                        Pick from Valuation Guide
                      </span>
                      <span class={`block text-[11px] ${ui.textMuted} mt-0.5`}>
                        Browse or search and add items one by one
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      setAddPickerOpen(false);
                      onPasteList();
                    }}
                    class="w-full flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-400 dark:hover:border-emerald-600 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/40 px-3 py-2.5 text-left transition disabled:opacity-50"
                  >
                    <span class="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                      <IconList class="w-4 h-4" />
                    </span>
                    <span class="min-w-0">
                      <span class="block text-xs font-bold text-slate-900 dark:text-slate-100">
                        Paste a List
                      </span>
                      <span class={`block text-[11px] ${ui.textMuted} mt-0.5`}>
                        Add multiple items at once from a list or file
                      </span>
                    </span>
                  </button>
                </div>
              </div>
            )}

            {basket.items.length === 0 ? (
              <div class={`${ui.surfaceSubtle} p-6 text-center text-xs ${ui.textMuted}`}>
                Your basket is empty. Tap <strong>+ Add Items</strong> to pick from the Valuation
                Guide or paste a list.
              </div>
            ) : (
              <div class="space-y-2.5">
                {basket.items.map((item) => {
                  const isZero = item.quantity === 0;
                  const isChangingItem = editingLineId === item.lineId;
                  const cat = item.catalogItem;
                  const activeQuality = cat
                    ? deriveQualityForCatalogFmv(cat, item.unitFmv)
                    : 'Custom';
                  const lineTotal = round2(item.quantity * (item.unitFmv || 0));
                  const displayPath = cat ? formatCatalogDisplayCategory(cat) : item.category;

                  return (
                    <div
                      key={item.lineId}
                      class={`rounded-2xl border bg-white dark:bg-slate-900 p-3 space-y-2.5 transition ${
                        isZero
                          ? 'opacity-60 border-dashed border-slate-300 dark:border-slate-700'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                          <div class="flex flex-wrap items-center gap-1.5">
                            <span class="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {item.itemName}
                            </span>
                            {!cat ? (
                              <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800">
                                Custom
                              </span>
                            ) : (
                              activeQuality === 'Custom' && (
                                <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800">
                                  Custom price
                                </span>
                              )
                            )}
                            {isZero && (
                              <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                                {item.donationId ? '0 qty · removes on save' : '0 qty · dropped on save'}
                              </span>
                            )}
                          </div>
                          {displayPath && (
                            <div class={`text-[11px] ${ui.textMuted}`}>{displayPath}</div>
                          )}
                        </div>
                        <div class="flex items-center gap-1 shrink-0">
                          <span
                            class={`text-sm font-bold tabular-nums mr-0.5 ${
                              isZero ? ui.textMuted : ui.textAccent
                            }`}
                          >
                            {formatCurrency(lineTotal)}
                          </span>
                          <button
                            type="button"
                            disabled={saving}
                            aria-label={
                              isChangingItem
                                ? `Close item changer for ${item.itemName}`
                                : `Change ${item.itemName}`
                            }
                            aria-expanded={isChangingItem}
                            aria-controls={
                              isChangingItem ? `basket-change-item-${item.lineId}` : undefined
                            }
                            onClick={() =>
                              isChangingItem ? closeItemChanger() : openItemChanger(item)
                            }
                            class={ui.btnGhost}
                          >
                            <IconEdit class="w-3.5 h-3.5" />
                            <span>{isChangingItem ? 'Close' : 'Change'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            aria-label={`Remove ${item.itemName}`}
                            onClick={() => {
                              if (isChangingItem) closeItemChanger();
                              onUpdateBasket((prev) => removeBasketLine(prev, item.lineId));
                            }}
                            class={ui.btnGhostDanger}
                          >
                            <IconTrash />
                          </button>
                        </div>
                      </div>

                      {isChangingItem && (
                        <div
                          id={`basket-change-item-${item.lineId}`}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.stopPropagation();
                              closeItemChanger();
                            }
                          }}
                          class={`${ui.surfaceSubtle} p-3 space-y-2.5`}
                        >
                          <div class="flex flex-wrap items-center justify-between gap-2">
                            <span class="text-xs font-semibold text-slate-700 dark:text-slate-200">
                              Change Item
                            </span>
                            <div class="flex items-center gap-3">
                              <button
                                type="button"
                                aria-expanded={itemShowCategories}
                                onClick={() => setItemShowCategories((v) => !v)}
                                class="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                              >
                                {itemShowCategories ? 'Back to search' : 'Browse categories'}
                              </button>
                              <button
                                type="button"
                                onClick={closeItemChanger}
                                class="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                              >
                                Close
                              </button>
                            </div>
                          </div>

                          <div class="relative">
                            <input
                              ref={itemSearchInputRef}
                              type="text"
                              aria-label="Search Valuation Guide to replace item"
                              value={itemSearchQuery}
                              onInput={(e) => {
                                setItemSearchQuery((e.target as HTMLInputElement).value);
                                if (itemShowCategories) setItemShowCategories(false);
                              }}
                              placeholder="Type an item name (e.g. women's shirt, sofa, toaster)…"
                              class={`${ui.input} !py-1.5 !text-xs pr-8`}
                            />
                            {itemSearchQuery && (
                              <button
                                type="button"
                                aria-label="Clear replacement search"
                                onClick={() => {
                                  setItemSearchQuery('');
                                  itemSearchInputRef.current?.focus();
                                }}
                                class="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
                              >
                                <IconClose class="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>

                          {itemShowCategories ? (
                            <div class="pt-1">
                              <CatalogExplorer
                                items={catalog}
                                mode="picker"
                                actionLabel="Select"
                                compact
                                hideSearch
                                onSelectItem={(picked) => handlePickReplacementItem(item, picked)}
                              />
                            </div>
                          ) : (
                            itemSearchQuery.trim() &&
                            (itemSearchMatches.length > 0 ? (
                              <div
                                class={`rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ${ui.divider} max-h-56 overflow-y-auto overscroll-contain`}
                              >
                                {itemSearchMatches.map((cand) => (
                                  <button
                                    key={cand.rowIndex}
                                    type="button"
                                    onClick={() => handlePickReplacementItem(item, cand)}
                                    class="w-full text-left flex items-center justify-between gap-3 px-3 py-2 hover:bg-emerald-50/60 dark:hover:bg-emerald-950/40 transition"
                                  >
                                    <div class="min-w-0">
                                      <div class="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                        {cand.item}
                                      </div>
                                      <div class={`text-[11px] ${ui.textMuted} truncate`}>
                                        {formatCatalogDisplayCategory(cand)}
                                      </div>
                                    </div>
                                    <div class="text-right tabular-nums shrink-0">
                                      <div class={`text-xs font-semibold ${ui.textAccent}`}>
                                        Hi {formatCurrency(cand.effectiveHigh)}
                                      </div>
                                      <div class={`text-[11px] ${ui.textMuted}`}>
                                        Med {formatCurrency(cand.effectiveMedium)}
                                      </div>
                                    </div>
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <p class={`text-xs ${ui.textMuted}`}>
                                No Valuation Guide items matched “{itemSearchQuery.trim()}”. Try a
                                simpler word, tap Browse categories, or use it as a custom item.
                              </p>
                            ))
                          )}

                          {itemSearchQuery.trim() && (
                            <div class="flex justify-end pt-0.5">
                              <button
                                type="button"
                                onClick={() => handleUseCustomName(item)}
                                class="text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline"
                              >
                                Use “{itemSearchQuery.trim()}” as custom item
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      <div class="flex flex-wrap sm:flex-nowrap items-center gap-2">
                        {/* Qty Stepper (clamps at 0 without disappearing) */}
                        <div
                          class={`inline-flex items-center gap-1 rounded-xl border p-0.5 shrink-0 ${
                            isZero
                              ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700'
                              : 'bg-emerald-50 dark:bg-emerald-950/70 border-emerald-200 dark:border-emerald-800'
                          }`}
                        >
                          <button
                            type="button"
                            disabled={isZero}
                            aria-label={`Decrease quantity for ${item.itemName}`}
                            onClick={() =>
                              onUpdateBasket((prev) => stepCheckoutItemQty(prev, item.lineId, -1))
                            }
                            class="w-7 h-7 rounded-lg bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 disabled:opacity-40 font-bold text-sm flex items-center justify-center"
                          >
                            −
                          </button>
                          <span class="min-w-[26px] text-center text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            aria-label={`Increase quantity for ${item.itemName}`}
                            onClick={() =>
                              onUpdateBasket((prev) => stepCheckoutItemQty(prev, item.lineId, 1))
                            }
                            class="w-7 h-7 rounded-lg bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 font-bold text-sm flex items-center justify-center"
                          >
                            +
                          </button>
                        </div>

                        {/* 2-pill High | Med condition toggle for catalog items */}
                        {cat ? (
                          <div class="grid grid-cols-2 gap-1 flex-1 min-w-[100px] sm:flex-none sm:w-[120px]">
                            {(['High', 'Medium'] as const).map((tier) => (
                              <button
                                key={tier}
                                type="button"
                                onClick={() => handleSetCond(item.lineId, tier)}
                                class={`py-1.5 rounded-lg text-xs font-semibold border transition ${
                                  activeQuality === tier
                                    ? 'bg-emerald-50 dark:bg-emerald-950/70 border-emerald-500 text-emerald-800 dark:text-emerald-300'
                                    : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                                }`}
                              >
                                {tier === 'Medium' ? 'Med' : 'High'}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <span class={`text-[11px] ${ui.textMuted} flex-1 sm:flex-none`}>
                            Custom FMV
                          </span>
                        )}

                        <div class="w-[94px] sm:w-[104px] shrink-0">
                          <CurrencyInput
                            value={fmvDrafts[item.lineId] ?? formatCurrencyValue(item.unitFmv)}
                            onValueChange={(next) => handleFmvInput(item.lineId, next)}
                            ariaLabel={`Unit FMV for ${item.itemName}`}
                            class="!py-1.5 !text-xs"
                          />
                        </div>

                        <input
                          type="text"
                          value={item.notes}
                          onInput={(e) =>
                            onUpdateBasket((prev) =>
                              setBasketLineNotes(
                                prev,
                                item.lineId,
                                (e.target as HTMLInputElement).value
                              )
                            )
                          }
                          placeholder="Item note (optional)"
                          class={`${ui.input} !py-1.5 !text-xs flex-1 min-w-[120px]`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Section 3: Delete Entire Drop-Off (Edit Mode Only) */}
          {isEditing && basket.originalDonationIds.length > 0 && (
            <section class="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div class="text-xs font-bold text-rose-700 dark:text-rose-300">
                  Delete Entire Drop-Off
                </div>
                <p class="text-[11px] text-rose-700/80 dark:text-rose-300/80">
                  Removes all {basket.originalDonationIds.length} saved item
                  {basket.originalDonationIds.length === 1 ? '' : 's'} in this drop-off basket.
                </p>
              </div>
              {confirmDeleteDropOff ? (
                <div class="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setConfirmDeleteDropOff(false)}
                    class={`${ui.btnSecondary} !py-1.5 !px-3 !text-xs`}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleDeleteDropOff}
                    class={`${ui.btnDanger} !py-1.5 !px-3 !text-xs`}
                  >
                    {saving ? 'Deleting…' : 'Confirm Delete'}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmDeleteDropOff(true)}
                  class={`${ui.btnGhostDanger} border border-rose-200 dark:border-rose-800 !px-3 !py-1.5`}
                >
                  Delete Drop-Off
                </button>
              )}
            </section>
          )}
        </div>

        {/* Pinned Footer */}
        <div class={`${ui.modalFooter} flex flex-wrap items-center justify-between gap-3`}>
          <div>
            <span class={`text-xs ${ui.textMuted}`}>Basket Total: </span>
            <span class={`text-base font-bold ${ui.textAccent} tabular-nums`}>
              {formatCurrency(totals.totalValue)}
            </span>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={isEditing ? onClose : onKeepBrowsing}
              class={ui.btnSecondary}
            >
              {isEditing ? 'Cancel' : 'Keep Browsing'}
            </button>
            <button
              type="button"
              disabled={saving || (!isEditing && totals.activeLineCount === 0)}
              onClick={handleSubmit}
              class={ui.btnPrimary}
            >
              {saving
                ? 'Saving…'
                : isEditing
                  ? `Save Changes (${totals.activeLineCount})`
                  : `Complete (${totals.activeLineCount})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
