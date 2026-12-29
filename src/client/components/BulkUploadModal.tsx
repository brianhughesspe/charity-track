import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  CatalogItem,
  CharityRecord,
  DonationInput,
  GoodsQuality,
} from '../../shared/types';
import {
  matchBulkListToCatalog,
  stripBulkStopWords,
  type BulkMatchedRow,
} from '../../shared/bulkMatcher';
import { formatCatalogDisplayCategory, searchCatalogItems } from '../../shared/catalogTree';
import { round2 } from '../../shared/validation';
import { useScrollLock } from '../hooks';
import { formatCurrencyValue, parseCurrencyDraft } from '../currency';
import {
  appendBulkRowsToBasket,
  createEmptyBasket,
  deriveQualityForCatalogFmv,
  generateClientBatchId,
  previewBulkRowsForBasket,
  type BasketItem,
  type BulkBasketRowInput,
} from '../guideBasket';
import { formatCurrency, formatDisplayDate, todayIsoDate } from '../state';
import { ui } from '../ui';
import { CatalogExplorer } from './CatalogExplorer';
import { CurrencyInput } from './CurrencyInput';
import { IconClose, IconSearch, IconTrash } from './Icons';

interface BulkUploadModalProps {
  charities: CharityRecord[];
  catalog: CatalogItem[];
  selectedCharityId?: string;
  basketContext?: {
    charityName: string;
    donationDate: string;
    existingItems: BasketItem[];
    isEditing: boolean;
  };
  onClose: () => void;
  onRequestNewCharity: () => void;
  onSaveBulk: (inputs: DonationInput[]) => Promise<void>;
  onApplyToBasket?: (rows: BulkBasketRowInput[]) => void;
}

export function BulkUploadModal({
  charities,
  catalog,
  selectedCharityId,
  basketContext,
  onClose,
  onRequestNewCharity,
  onSaveBulk,
  onApplyToBasket,
}: BulkUploadModalProps) {
  useScrollLock(true);
  const isBasketMode = Boolean(basketContext && onApplyToBasket);
  const activeCharities = charities.filter((c) => !c.archived);
  const [charityId, setCharityId] = useState(
    selectedCharityId || (activeCharities.length === 1 ? activeCharities[0].charityId : '')
  );

  const prevSelectedCharityIdRef = useRef(selectedCharityId);
  useEffect(() => {
    const prevProp = prevSelectedCharityIdRef.current;
    prevSelectedCharityIdRef.current = selectedCharityId;
    if (selectedCharityId !== prevProp) {
      setCharityId((cur) =>
        (selectedCharityId && selectedCharityId.startsWith('temp-')) || !cur || cur === prevProp
          ? selectedCharityId || ''
          : cur
      );
    }
  }, [selectedCharityId]);
  const [donationDate, setDonationDate] = useState(todayIsoDate());
  const [defaultQuality, setDefaultQuality] = useState<GoodsQuality>('High');
  const [rawText, setRawText] = useState('');
  const [rows, setRows] = useState<BulkMatchedRow[]>([]);
  const [fmvDrafts, setFmvDrafts] = useState<Record<string, string>>({});
  const [step, setStep] = useState<'input' | 'review'>('input');
  const [searchingRowId, setSearchingRowId] = useState<string | null>(null);
  const [rowSearchQuery, setRowSearchQuery] = useState('');
  const [rowShowCategories, setRowShowCategories] = useState(false);
  const rowSearchInputRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (searchingRowId) {
      rowSearchInputRef.current?.focus();
    }
  }, [searchingRowId]);

  const openRowSearch = (row: BulkMatchedRow) => {
    setSearchingRowId(row.id);
    setRowSearchQuery(stripBulkStopWords(row.itemQuery));
    setRowShowCategories(false);
  };

  const closeRowSearch = () => {
    setSearchingRowId(null);
    setRowSearchQuery('');
    setRowShowCategories(false);
  };

  const rowSearchMatches = useMemo(() => {
    if (!searchingRowId) return [];
    const q = rowSearchQuery.trim();
    if (!q) return [];
    return searchCatalogItems(catalog, q, 15);
  }, [searchingRowId, rowSearchQuery, catalog]);

  const handleFileUpload = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setError('List file is too large (max 1 MB).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setRawText(String(reader.result || ''));
    };
    reader.onerror = () => {
      setError('Could not read uploaded file.');
    };
    reader.readAsText(file);
  };

  const handleMatch = () => {
    setError('');
    if (!isBasketMode && !charityId) {
      setError('Please select a charity first.');
      return;
    }
    if (!rawText.trim()) {
      setError('Paste a list of items or upload a .txt / .csv file first.');
      return;
    }
    const matched = matchBulkListToCatalog(rawText, catalog, defaultQuality);
    if (matched.length === 0) {
      setError('No items could be parsed from that list.');
      return;
    }
    setRows(matched);
    const initialDrafts: Record<string, string> = {};
    for (const r of matched) {
      initialDrafts[r.id] = r.unitFmv > 0 ? formatCurrencyValue(r.unitFmv) : '';
    }
    setFmvDrafts(initialDrafts);
    closeRowSearch();
    setStep('review');
  };

  const updateRow = (id: string, patch: Partial<BulkMatchedRow>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const pickCatalogItemForRow = (row: BulkMatchedRow, picked: CatalogItem) => {
    const q: GoodsQuality =
      row.quality === 'Medium'
        ? 'Medium'
        : row.quality === 'High'
          ? 'High'
          : defaultQuality;
    const nextFmv = q === 'Medium' ? picked.effectiveMedium : picked.effectiveHigh;
    const alreadyInCandidates = row.candidates.some((c) => c.item.rowIndex === picked.rowIndex);
    const nextCandidates = alreadyInCandidates
      ? row.candidates
      : [{ item: picked, score: 1.0 }, ...row.candidates];
    updateRow(row.id, {
      selectedItem: picked,
      candidates: nextCandidates,
      confidence: 'matched',
      quality: q,
      itemName: picked.item,
      category: formatCatalogDisplayCategory(picked),
      unitFmv: nextFmv,
    });
    setFmvDrafts((prev) => ({
      ...prev,
      [row.id]: formatCurrencyValue(nextFmv),
    }));
    if (searchingRowId === row.id) {
      closeRowSearch();
    }
  };

  const includedRows = useMemo(() => rows.filter((r) => r.included), [rows]);
  const mergePreview = useMemo(
    () => previewBulkRowsForBasket(basketContext ? basketContext.existingItems : [], includedRows),
    [basketContext, includedRows]
  );
  const mergeSummary = useMemo(() => {
    let newLines = 0;
    let combinedRows = 0;
    let validRows = 0;
    const updatedLineIds = new Set<string>();
    for (const r of includedRows) {
      const p = mergePreview[r.id];
      if (!p) continue;
      validRows++;
      if (p.kind === 'update') {
        updatedLineIds.add(p.targetLineId);
      } else if (p.mergedWithEarlierBulkRow) {
        combinedRows++;
      } else {
        newLines++;
      }
    }
    return { newLines, updatedLines: updatedLineIds.size, combinedRows, validRows };
  }, [mergePreview, includedRows]);
  const batchTotal = useMemo(
    () =>
      round2(
        includedRows.reduce((sum, r) => {
          const q = Number.isInteger(r.quantity) && r.quantity > 0 ? r.quantity : 0;
          const f = Number.isFinite(r.unitFmv) && r.unitFmv > 0 ? r.unitFmv : 0;
          return sum + round2(q * f);
        }, 0)
      ),
    [includedRows]
  );

  const handleSave = async () => {
    if (submittingRef.current) return;
    setError('');
    if (!isBasketMode && (!donationDate || !/^\d{4}-\d{2}-\d{2}$/.test(donationDate))) {
      setError('Please enter a valid donation date.');
      return;
    }
    if (includedRows.length === 0) {
      setError('Select at least one item to add.');
      return;
    }
    const invalidRow = includedRows.find(
      (r) =>
        !r.itemName.trim() ||
        !Number.isInteger(r.quantity) ||
        r.quantity < 1 ||
        r.quantity > 10000 ||
        !Number.isFinite(r.unitFmv) ||
        r.unitFmv < 0.01 ||
        r.unitFmv > 100000
    );
    if (invalidRow) {
      setError(
        `Check "${invalidRow.itemName || invalidRow.rawLine}": quantity must be 1–10,000 and unit FMV must be $0.01–$100,000.`
      );
      return;
    }

    const overflowRow = includedRows.find(
      (r) => (mergePreview[r.id]?.unclampedNextQty ?? 0) > 10000
    );
    if (overflowRow) {
      const combined = mergePreview[overflowRow.id]?.unclampedNextQty ?? 0;
      setError(
        `Check "${overflowRow.itemName || overflowRow.rawLine}": combined quantity (${combined.toLocaleString()}) exceeds the 10,000 per-line limit.`
      );
      return;
    }

    const bulkInputs: BulkBasketRowInput[] = includedRows.map((r) => ({
      id: r.id,
      selectedItem: r.selectedItem,
      itemName: r.itemName.trim(),
      category: r.category,
      quality: r.quality,
      quantity: r.quantity,
      unitFmv: r.unitFmv,
    }));

    if (isBasketMode && onApplyToBasket) {
      submittingRef.current = true;
      onApplyToBasket(bulkInputs);
      return;
    }

    submittingRef.current = true;
    setSaving(true);
    try {
      const batchId = generateClientBatchId();
      const combinedItems = appendBulkRowsToBasket(
        createEmptyBasket(donationDate),
        bulkInputs
      ).basket.items;
      const payload: DonationInput[] = combinedItems.map((it) => ({
        charityId,
        donationDate,
        type: 'goods',
        itemName: it.itemName,
        category: it.category,
        quality: it.quality,
        quantity: it.quantity,
        unitFmv: it.unitFmv,
        batchId,
        isCustomItem: it.isCustomItem,
      }));
      await onSaveBulk(payload);
      onClose();
    } catch (err) {
      submittingRef.current = false;
      setError(err instanceof Error ? err.message : 'Failed to save bulk donations.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div class={ui.modalBackdrop} role="dialog" aria-modal="true" aria-labelledby="bulk-modal-title">
      <div class={`${ui.modalPanel} max-w-3xl`}>
        <div class={ui.modalHeader}>
          <div>
            <h2 id="bulk-modal-title" class="text-base font-bold text-slate-900 dark:text-slate-100">
              {isBasketMode ? 'Paste Items Into Basket' : 'Bulk Add Goods Donations'}
            </h2>
            <p class="text-xs text-slate-500 dark:text-slate-400">
              {isBasketMode
                ? 'Paste a list or upload a .txt/.csv file to add or merge items into this drop-off.'
                : 'Paste a list or upload a .txt/.csv file to auto-match against your Valuation Guide.'}
            </p>
          </div>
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

        <div class={`${ui.modalBody} space-y-4`}>
          {error && <div class={ui.alertError}>{error}</div>}

          {isBasketMode && basketContext ? (
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div class={`${ui.surfaceSubtle} sm:col-span-2 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300`}>
                <span class={ui.textMuted}>Adding to drop-off: </span>
                <strong class="text-slate-900 dark:text-slate-100">
                  {basketContext.charityName || 'Charity not set yet'}
                </strong>
                {basketContext.donationDate
                  ? ` · ${formatDisplayDate(basketContext.donationDate)}`
                  : ''}
              </div>
              <div>
                <label class={ui.label}>Default Condition</label>
                <select
                  value={defaultQuality}
                  onChange={(e) => setDefaultQuality((e.target as HTMLSelectElement).value as GoodsQuality)}
                  class={`${ui.select} w-full`}
                >
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                </select>
              </div>
            </div>
          ) : (
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <div class="flex items-center justify-between mb-1">
                  <label class="text-xs font-semibold text-slate-700 dark:text-slate-300">Charity *</label>
                  <button
                    type="button"
                    onClick={onRequestNewCharity}
                    class="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                  >
                    + New
                  </button>
                </div>
                <select
                  value={charityId}
                  onChange={(e) => setCharityId((e.target as HTMLSelectElement).value)}
                  class={`${ui.select} w-full`}
                >
                  <option value="">Select charity…</option>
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
                  value={donationDate}
                  onInput={(e) => setDonationDate((e.target as HTMLInputElement).value)}
                  class={ui.input}
                />
              </div>

              <div>
                <label class={ui.label}>Default Condition</label>
                <select
                  value={defaultQuality}
                  onChange={(e) => setDefaultQuality((e.target as HTMLSelectElement).value as GoodsQuality)}
                  class={`${ui.select} w-full`}
                >
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                </select>
              </div>
            </div>
          )}

          {step === 'input' ? (
            <div class="space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <label class="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Items List (one per line)
                </label>
                <label class={`${ui.btnSecondary} !py-1 !px-3 !text-xs cursor-pointer`}>
                  Upload .txt / .csv
                  <input
                    type="file"
                    accept=".txt,.csv,text/plain,text/csv"
                    onChange={handleFileUpload}
                    class="hidden"
                  />
                </label>
              </div>
              <textarea
                rows={8}
                value={rawText}
                onInput={(e) => setRawText((e.target as HTMLTextAreaElement).value)}
                placeholder={"Examples:\n3 men's dress shirts\nEnd Table x2\n4 hardcover books (medium)\nJeans, 2"}
                class={`${ui.input} font-mono text-xs`}
              />
            </div>
          ) : (
            <div class="space-y-3">
              <div class="flex items-center justify-between">
                <span class="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Review Matches ({includedRows.length} of {rows.length} selected)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    closeRowSearch();
                    setStep('input');
                  }}
                  class="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  ← Edit Raw List
                </button>
              </div>

              <div class="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((r) => {
                  const isSearching = searchingRowId === r.id;
                  const hasBestGuess =
                    r.candidates.length > 0 &&
                    (r.candidates[0].score >= 0.4 ||
                      r.selectedItem?.rowIndex === r.candidates[0].item.rowIndex);
                  const bestCandidate = hasBestGuess ? r.candidates[0] : null;
                  const otherCandidates = hasBestGuess ? r.candidates.slice(1) : r.candidates;
                  const useMediumPrice =
                    r.quality === 'Medium' ||
                    (r.quality === 'Custom' && defaultQuality === 'Medium');
                  const optionPrice = (item: CatalogItem) =>
                    useMediumPrice ? item.effectiveMedium : item.effectiveHigh;
                  const currentSelectVal = r.selectedItem
                    ? String(r.selectedItem.rowIndex)
                    : 'custom';

                  return (
                    <div
                      key={r.id}
                      class={`p-3 space-y-2 ${!r.included ? 'opacity-45' : ''}`}
                    >
                      <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                          <div class="flex flex-wrap items-center gap-1.5">
                            <span class="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {r.rawLine}
                            </span>
                            <span
                              class={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                                r.confidence === 'matched'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300'
                                  : r.confidence === 'review'
                                    ? 'bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {r.confidence === 'matched'
                                ? 'Matched'
                                : r.confidence === 'review'
                                  ? 'Needs Review'
                                  : 'Custom'}
                            </span>
                            {r.included && mergePreview[r.id] && (() => {
                              const plan = mergePreview[r.id];
                              const overflows = plan.unclampedNextQty > 10000;
                              const badgeCls = overflows
                                ? 'text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800 tabular-nums'
                                : 'text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-800 tabular-nums';
                              if (plan.kind === 'update') {
                                return (
                                  <span class={badgeCls}>
                                    {plan.restoredFromZero
                                      ? `Restores qty (${plan.previousQty} → ${plan.unclampedNextQty})`
                                      : `Updates qty (${plan.previousQty} → ${plan.unclampedNextQty})`}
                                  </span>
                                );
                              }
                              if (plan.mergedWithEarlierBulkRow) {
                                return (
                                  <span class={badgeCls}>
                                    Combines ({plan.previousQty} → {plan.unclampedNextQty})
                                  </span>
                                );
                              }
                              if (!isBasketMode) return null;
                              return (
                                <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                  New line
                                </span>
                              );
                            })()}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (r.included && isSearching) closeRowSearch();
                            updateRow(r.id, { included: !r.included });
                          }}
                          aria-label={r.included ? 'Exclude row' : 'Include row'}
                          class={ui.btnGhostDanger}
                        >
                          <IconTrash />
                          <span>{r.included ? 'Remove' : 'Restore'}</span>
                        </button>
                      </div>

                      <div class="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                        <div class="sm:col-span-7 flex items-center gap-1.5 min-w-0">
                          <select
                            aria-label="Matched catalog item"
                            value={currentSelectVal}
                            onChange={(e) => {
                              const selectEl = e.target as HTMLSelectElement;
                              const val = selectEl.value;
                              if (val === '__search__') {
                                selectEl.value = currentSelectVal;
                                openRowSearch(r);
                                return;
                              }
                              if (val === 'custom') {
                                if (isSearching) closeRowSearch();
                                updateRow(r.id, {
                                  selectedItem: null,
                                  confidence: 'custom',
                                  quality: 'Custom',
                                  itemName: r.itemQuery,
                                  category: '',
                                });
                              } else {
                                const picked = r.candidates.find(
                                  (c) => String(c.item.rowIndex) === val
                                )?.item;
                                if (picked) {
                                  pickCatalogItemForRow(r, picked);
                                }
                              }
                            }}
                            class={`${ui.select} flex-1 min-w-0 !py-1.5 !text-xs`}
                          >
                            {bestCandidate && (
                              <optgroup label="Best guess">
                                <option
                                  key={bestCandidate.item.rowIndex}
                                  value={String(bestCandidate.item.rowIndex)}
                                >
                                  {bestCandidate.item.item} —{' '}
                                  {formatCatalogDisplayCategory(bestCandidate.item)} ($
                                  {optionPrice(bestCandidate.item).toFixed(2)})
                                </option>
                              </optgroup>
                            )}
                            {otherCandidates.length > 0 && (
                              <optgroup label={bestCandidate ? 'Other guesses' : 'Possible matches'}>
                                {otherCandidates.map((c) => (
                                  <option key={c.item.rowIndex} value={String(c.item.rowIndex)}>
                                    {c.item.item} — {formatCatalogDisplayCategory(c.item)} ($
                                    {optionPrice(c.item).toFixed(2)})
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            <option value="custom">Custom: {r.itemQuery}</option>
                            <option value="__search__">Search Valuation Guide…</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => (isSearching ? closeRowSearch() : openRowSearch(r))}
                            aria-expanded={isSearching}
                            aria-controls={isSearching ? `bulk-search-${r.id}` : undefined}
                            class={`${ui.btnSecondary} !py-1.5 !px-2.5 !text-xs shrink-0 whitespace-nowrap`}
                          >
                            <IconSearch class="w-3.5 h-3.5" />
                            <span>{isSearching ? 'Close' : 'Search Guide'}</span>
                          </button>
                        </div>

                        <div class="grid grid-cols-[60px_1fr_92px] sm:grid-cols-[58px_1fr_92px] sm:col-span-5 gap-2">
                          <input
                            type="number"
                            min={1}
                            max={10000}
                            step={1}
                            aria-label="Quantity"
                            value={r.quantity || ''}
                            onInput={(e) =>
                              updateRow(r.id, { quantity: Number((e.target as HTMLInputElement).value) || 0 })
                            }
                            class={`${ui.input} !py-1.5 !px-2 !text-xs tabular-nums`}
                          />
                          <select
                            aria-label="Condition"
                            value={r.quality}
                            onChange={(e) => {
                              const q = (e.target as HTMLSelectElement).value as GoodsQuality;
                              const nextFmv =
                                r.selectedItem && q === 'High'
                                  ? r.selectedItem.effectiveHigh
                                  : r.selectedItem && q === 'Medium'
                                    ? r.selectedItem.effectiveMedium
                                    : r.unitFmv;
                              updateRow(r.id, { quality: q, unitFmv: nextFmv });
                              setFmvDrafts((prev) => ({
                                ...prev,
                                [r.id]: nextFmv > 0 ? formatCurrencyValue(nextFmv) : '',
                              }));
                            }}
                            class={`${ui.select} !py-1.5 !pl-2 !pr-8 !text-xs`}
                          >
                            <option value="High">High</option>
                            <option value="Medium">Med</option>
                            <option value="Custom">Custom</option>
                          </select>
                          <CurrencyInput
                            ariaLabel="Unit FMV"
                            value={fmvDrafts[r.id] ?? (r.unitFmv > 0 ? formatCurrencyValue(r.unitFmv) : '')}
                            onValueChange={(next) => {
                              setFmvDrafts((prev) => ({ ...prev, [r.id]: next }));
                              const parsed = parseCurrencyDraft(next);
                              updateRow(r.id, {
                                unitFmv: parsed ?? 0,
                                quality:
                                  parsed !== null
                                    ? deriveQualityForCatalogFmv(r.selectedItem, parsed)
                                    : 'Custom',
                              });
                            }}
                            class="!py-1.5 !pr-2 !text-xs"
                          />
                        </div>
                      </div>

                      {isSearching && (
                        <div id={`bulk-search-${r.id}`} class={`${ui.surfaceSubtle} p-3 space-y-2.5`}>
                          <div class="flex flex-wrap items-center justify-between gap-2">
                            <span class="text-xs font-semibold text-slate-700 dark:text-slate-200">
                              Search Valuation Guide
                            </span>
                            <div class="flex items-center gap-3">
                              <button
                                type="button"
                                aria-expanded={rowShowCategories}
                                onClick={() => setRowShowCategories((v) => !v)}
                                class="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                              >
                                {rowShowCategories ? 'Back to search' : 'Browse categories'}
                              </button>
                              <button
                                type="button"
                                onClick={closeRowSearch}
                                class="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                              >
                                Close
                              </button>
                            </div>
                          </div>

                          <div class="relative">
                            <input
                              ref={rowSearchInputRef}
                              type="text"
                              aria-label="Search Valuation Guide for this item"
                              value={rowSearchQuery}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') closeRowSearch();
                              }}
                              onInput={(e) => {
                                setRowSearchQuery((e.target as HTMLInputElement).value);
                                if (rowShowCategories) setRowShowCategories(false);
                              }}
                              placeholder="Type an item name (e.g. women's shirt, sofa, toaster)…"
                              class={`${ui.input} !py-1.5 !text-xs pr-8`}
                            />
                            {rowSearchQuery && (
                              <button
                                type="button"
                                aria-label="Clear guide search"
                                onClick={() => setRowSearchQuery('')}
                                class="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
                              >
                                <IconClose class="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>

                          {rowShowCategories ? (
                            <div class="pt-1">
                              <CatalogExplorer
                                items={catalog}
                                mode="picker"
                                actionLabel="Select"
                                compact
                                hideSearch
                                onSelectItem={(item) => pickCatalogItemForRow(r, item)}
                              />
                            </div>
                          ) : (
                            rowSearchQuery.trim() && (
                              rowSearchMatches.length > 0 ? (
                                <div
                                  class={`rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ${ui.divider} max-h-56 overflow-y-auto overscroll-contain`}
                                >
                                  {rowSearchMatches.map((item) => (
                                    <button
                                      key={item.rowIndex}
                                      type="button"
                                      onClick={() => pickCatalogItemForRow(r, item)}
                                      class="w-full text-left flex items-center justify-between gap-3 px-3 py-2 hover:bg-emerald-50/60 dark:hover:bg-emerald-950/40 transition"
                                    >
                                      <div class="min-w-0">
                                        <div class="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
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
                              ) : (
                                <p class={`text-xs ${ui.textMuted}`}>
                                  No Valuation Guide items matched “{rowSearchQuery.trim()}”. Try a
                                  simpler word or tap Browse categories above.
                                </p>
                              )
                            )
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Pinned footer */}
        <div class={ui.modalFooter}>
          {step === 'input' ? (
            <div class="flex justify-end gap-2">
              <button type="button" onClick={onClose} class={ui.btnSecondary}>
                Cancel
              </button>
              <button type="button" onClick={handleMatch} class={ui.btnPrimary}>
                Auto-Match Items
              </button>
            </div>
          ) : (
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="text-sm">
                <div>
                  <span class={ui.textMuted}>{isBasketMode ? 'Adding: ' : 'Batch Total: '}</span>
                  <strong class={`${ui.textAccent} tabular-nums`}>{formatCurrency(batchTotal)}</strong>
                </div>
                {isBasketMode && includedRows.length > 0 && (
                  <div class={`text-[11px] ${ui.textMuted}`}>
                    {mergeSummary.newLines > 0 &&
                      `${mergeSummary.newLines} new line${mergeSummary.newLines === 1 ? '' : 's'}`}
                    {mergeSummary.newLines > 0 && mergeSummary.updatedLines > 0 && ' · '}
                    {mergeSummary.updatedLines > 0 &&
                      `${mergeSummary.updatedLines} existing updated`}
                  </div>
                )}
                {!isBasketMode && mergeSummary.combinedRows > 0 && mergeSummary.validRows === includedRows.length && (
                  <div class={`text-[11px] ${ui.textMuted}`}>
                    {mergeSummary.validRows} rows → {mergeSummary.newLines} combined line
                    {mergeSummary.newLines === 1 ? '' : 's'}
                  </div>
                )}
              </div>
              <div class="flex gap-2">
                <button type="button" disabled={saving} onClick={onClose} class={ui.btnSecondary}>
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving || includedRows.length === 0}
                  onClick={handleSave}
                  class={ui.btnPrimary}
                >
                  {saving
                    ? 'Saving…'
                    : isBasketMode
                      ? `Add ${includedRows.length} Item${includedRows.length === 1 ? '' : 's'} to Basket`
                      : (() => {
                          const saveCount =
                            mergeSummary.combinedRows > 0 &&
                            mergeSummary.validRows === includedRows.length
                              ? mergeSummary.newLines
                              : includedRows.length;
                          return `Save ${saveCount} Item${saveCount === 1 ? '' : 's'}`;
                        })()}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
