import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  CatalogItem,
  CharityRecord,
  DonationInput,
  GoodsQuality,
} from '../../shared/types';
import { matchBulkListToCatalog, type BulkMatchedRow } from '../../shared/bulkMatcher';
import { formatCatalogDisplayCategory } from '../../shared/catalogTree';
import { round2 } from '../../shared/validation';
import { useScrollLock } from '../hooks';
import { formatCurrencyValue, parseCurrencyDraft } from '../currency';
import { deriveQualityForCatalogFmv, generateClientBatchId } from '../guideBasket';
import { formatCurrency, todayIsoDate } from '../state';
import { ui } from '../ui';
import { CurrencyInput } from './CurrencyInput';
import { IconClose, IconTrash } from './Icons';

interface BulkUploadModalProps {
  charities: CharityRecord[];
  catalog: CatalogItem[];
  selectedCharityId?: string;
  onClose: () => void;
  onRequestNewCharity: () => void;
  onSaveBulk: (inputs: DonationInput[]) => Promise<void>;
}

export function BulkUploadModal({
  charities,
  catalog,
  selectedCharityId,
  onClose,
  onRequestNewCharity,
  onSaveBulk,
}: BulkUploadModalProps) {
  useScrollLock(true);
  const activeCharities = charities.filter((c) => !c.archived);
  const [charityId, setCharityId] = useState(selectedCharityId || activeCharities[0]?.charityId || '');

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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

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
    if (!charityId) {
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
    setStep('review');
  };

  const updateRow = (id: string, patch: Partial<BulkMatchedRow>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const includedRows = useMemo(() => rows.filter((r) => r.included), [rows]);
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
    setError('');
    if (!donationDate || !/^\d{4}-\d{2}-\d{2}$/.test(donationDate)) {
      setError('Please enter a valid donation date.');
      return;
    }
    if (includedRows.length === 0) {
      setError('Select at least one item to save.');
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

    setSaving(true);
    try {
      const batchId = generateClientBatchId();
      const payload: DonationInput[] = includedRows.map((r) => ({
        charityId,
        donationDate,
        type: 'goods',
        itemName: r.itemName.trim(),
        category: r.category,
        quality: r.quality,
        quantity: r.quantity,
        unitFmv: r.unitFmv,
        batchId,
        isCustomItem: !r.selectedItem,
      }));
      await onSaveBulk(payload);
      onClose();
    } catch (err) {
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
              Bulk Add Goods Donations
            </h2>
            <p class="text-xs text-slate-500 dark:text-slate-400">
              Paste a list or upload a .txt/.csv file to auto-match against your Valuation Guide.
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
                  onClick={() => setStep('input')}
                  class="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  ← Edit Raw List
                </button>
              </div>

              <div class="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((r) => (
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
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => updateRow(r.id, { included: !r.included })}
                        aria-label={r.included ? 'Exclude row' : 'Include row'}
                        class={ui.btnGhostDanger}
                      >
                        <IconTrash />
                        <span>{r.included ? 'Remove' : 'Restore'}</span>
                      </button>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <div class="sm:col-span-6">
                        <select
                          aria-label="Matched catalog item"
                          value={r.selectedItem ? String(r.selectedItem.rowIndex) : 'custom'}
                          onChange={(e) => {
                            const val = (e.target as HTMLSelectElement).value;
                            if (val === 'custom') {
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
                                const q = r.quality === 'Medium' ? 'Medium' : 'High';
                                const nextFmv =
                                  q === 'Medium' ? picked.effectiveMedium : picked.effectiveHigh;
                                updateRow(r.id, {
                                  selectedItem: picked,
                                  confidence: 'matched',
                                  quality: q,
                                  itemName: picked.item,
                                  category: formatCatalogDisplayCategory(picked),
                                  unitFmv: nextFmv,
                                });
                                setFmvDrafts((prev) => ({
                                  ...prev,
                                  [r.id]: formatCurrencyValue(nextFmv),
                                }));
                              }
                            }
                          }}
                          class={`${ui.select} w-full !py-1.5 !text-xs`}
                        >
                          {r.candidates.map((c) => (
                            <option key={c.item.rowIndex} value={String(c.item.rowIndex)}>
                              {c.item.item} — {formatCatalogDisplayCategory(c.item)} ($
                              {c.item.effectiveHigh.toFixed(2)})
                            </option>
                          ))}
                          <option value="custom">Custom: {r.itemQuery}</option>
                        </select>
                      </div>

                      <div class="grid grid-cols-[64px_1fr_98px] sm:grid-cols-3 sm:col-span-6 gap-2">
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
                  </div>
                ))}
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
                <span class={ui.textMuted}>Batch Total: </span>
                <strong class={`${ui.textAccent} tabular-nums`}>{formatCurrency(batchTotal)}</strong>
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
                  {saving ? 'Saving…' : `Save ${includedRows.length} Item${includedRows.length === 1 ? '' : 's'}`}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
