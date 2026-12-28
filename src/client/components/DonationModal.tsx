import { useEffect, useState } from 'preact/hooks';
import type {
  CatalogItem,
  CharityRecord,
  DonationInput,
  DonationRecord,
  GoodsQuality,
  PaymentType,
} from '../../shared/types';
import { round2 } from '../../shared/validation';
import {
  ALLOWED_RECEIPT_MIMES,
  MAX_RECEIPT_BYTES,
  parseReceiptRef,
} from '../../shared/receiptRef';
import { api } from '../api';
import {
  formatCurrency,
  resetForSaveAndAddAnother,
  type DonationFormState,
} from '../state';
import { CatalogExplorer } from './CatalogExplorer';

interface DonationModalProps {
  token: string;
  initialForm: DonationFormState;
  charities: CharityRecord[];
  catalog: CatalogItem[];
  onClose: () => void;
  onSubmitDonation: (payload: DonationInput, keepOpen: boolean) => Promise<void>;
  onRequestNewCharity: () => void;
}

const PAYMENT_TYPES: PaymentType[] = ['Cash', 'Card', 'Check', 'DAF', 'Payroll', 'Other'];

export function DonationModal({
  token,
  initialForm,
  charities,
  catalog,
  onClose,
  onSubmitDonation,
  onRequestNewCharity,
}: DonationModalProps) {
  const [form, setForm] = useState<DonationFormState>(initialForm);
  const [selectedCatalogItem, setSelectedCatalogItem] = useState<CatalogItem | null>(() =>
    initialForm.itemName
      ? catalog.find((c) => c.item.toLowerCase() === initialForm.itemName.trim().toLowerCase()) ?? null
      : null
  );
  const [showExplorer, setShowExplorer] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [error, setError] = useState('');

  const fileToBase64 = (file: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const str = String(reader.result || '');
        const idx = str.indexOf(',');
        resolve(idx >= 0 ? str.slice(idx + 1) : str);
      };
      reader.onerror = () => reject(new Error('Could not read file.'));
      reader.readAsDataURL(file);
    });

  const maybeCompressImage = async (file: File): Promise<{ blob: Blob; mimeType: string }> => {
    if (!file.type.startsWith('image/') || file.size <= 2 * 1024 * 1024) {
      return { blob: file, mimeType: file.type };
    }
    const imgUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode image.'));
        el.src = imgUrl;
      });
      const maxDim = 2000;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) return { blob: file, mimeType: file.type };
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const compressed = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.82)
      );
      if (compressed && compressed.size < file.size) {
        return { blob: compressed, mimeType: 'image/jpeg' };
      }
      return { blob: file, mimeType: file.type };
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  };

  const handleReceiptFileChange = async (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setError('');
    if (!(ALLOWED_RECEIPT_MIMES as readonly string[]).includes(file.type)) {
      setError('Unsupported file type. Upload a PDF, JPG, PNG, or WebP receipt.');
      return;
    }
    setUploadingReceipt(true);
    try {
      const { blob, mimeType } = await maybeCompressImage(file);
      if (blob.size > MAX_RECEIPT_BYTES) {
        setError('Receipt file exceeds the 5 MB limit even after compression.');
        return;
      }
      const base64Data = await fileToBase64(blob);
      const res = await api.receiptUpload(token, {
        filename: file.name,
        mimeType,
        base64Data,
      });
      setForm((prev) => ({ ...prev, receiptRef: res.receiptRef }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload receipt.');
    } finally {
      setUploadingReceipt(false);
    }
  };

  // Sync newly created charity selected from CharityModal while DonationModal is open
  useEffect(() => {
    if (initialForm.charityId && initialForm.charityId !== form.charityId) {
      setForm((prev) => ({ ...prev, charityId: initialForm.charityId }));
    }
  }, [initialForm.charityId]);

  const activeCharities = charities.filter((c) => !c.archived || c.charityId === form.charityId);

  const handleSelectCatalog = (item: CatalogItem) => {
    setSelectedCatalogItem(item);
    const quality: GoodsQuality = form.quality === 'Medium' ? 'Medium' : 'High';
    const fmv = quality === 'Medium' ? item.effectiveMedium : item.effectiveHigh;
    setForm((prev) => ({
      ...prev,
      itemName: item.item,
      category: item.category,
      quality,
      unitFmv: String(fmv),
      isCustomItem: false,
    }));
    setShowExplorer(false);
  };

  const handleQualityChange = (q: GoodsQuality) => {
    setForm((prev) => {
      let unitFmv = prev.unitFmv;
      if (selectedCatalogItem && q === 'High') unitFmv = String(selectedCatalogItem.effectiveHigh);
      if (selectedCatalogItem && q === 'Medium') unitFmv = String(selectedCatalogItem.effectiveMedium);
      return { ...prev, quality: q, unitFmv };
    });
  };

  const liveTotal =
    form.type === 'goods'
      ? round2((Number(form.quantity) || 0) * (Number(form.unitFmv) || 0))
      : round2(Number(form.amount) || 0);

  const submit = async (addAnother: boolean) => {
    setError('');
    setSaving(true);
    try {
      const payload: DonationInput =
        form.type === 'goods'
          ? {
              ...(form.donationId ? { donationId: form.donationId } : {}),
              ...(form.expectedUpdatedAt ? { expectedUpdatedAt: form.expectedUpdatedAt } : {}),
              charityId: form.charityId,
              donationDate: form.donationDate,
              type: 'goods',
              itemName: form.itemName,
              category: form.category,
              quality: form.quality,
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
              receiptRef: form.receiptRef,
              notes: form.notes,
            };

      await onSubmitDonation(payload, addAnother);
      if (addAnother) {
        setForm((prev) => resetForSaveAndAddAnother(prev));
        setSelectedCatalogItem(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save donation.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div class="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div class="w-full max-w-2xl bg-white rounded-2xl shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
        <div class="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <h2 class="text-base font-bold text-slate-900">
            {form.donationId ? 'Edit Donation' : 'Add Donation'}
          </h2>
          <button type="button" onClick={onClose} class="text-slate-400 hover:text-slate-700 text-lg">
            ✕
          </button>
        </div>

        <div class="p-6 space-y-5">
          {/* Segmented Goods | Cash switch */}
          <div class="grid grid-cols-2 rounded-xl bg-slate-100 p-1">
            {(['goods', 'cash'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setForm((prev) => ({ ...prev, type: t }))}
                class={`py-2 rounded-lg text-sm font-semibold transition ${
                  form.type === t
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t === 'goods' ? 'Goods (Non-Cash)' : 'Cash Donation'}
              </button>
            ))}
          </div>

          {error && (
            <div class="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}

          {/* Charity + Date */}
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div class="flex items-center justify-between mb-1">
                <label class="text-xs font-semibold text-slate-700">Charity *</label>
                <button
                  type="button"
                  onClick={onRequestNewCharity}
                  class="text-xs font-semibold text-emerald-700 hover:underline"
                >
                  + New Charity
                </button>
              </div>
              <select
                value={form.charityId}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, charityId: (e.target as HTMLSelectElement).value }))
                }
                class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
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
              <label class="block text-xs font-semibold text-slate-700 mb-1">Donation Date *</label>
              <input
                type="date"
                value={form.donationDate}
                onInput={(e) =>
                  setForm((prev) => ({ ...prev, donationDate: (e.target as HTMLInputElement).value }))
                }
                class="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {form.type === 'goods' ? (
            <div class="space-y-4">
              <div>
                <div class="flex items-center justify-between mb-1">
                  <label class="text-xs font-semibold text-slate-700">Item Description *</label>
                  <button
                    type="button"
                    onClick={() => setShowExplorer((v) => !v)}
                    class="text-xs font-semibold text-emerald-700 hover:underline"
                  >
                    {showExplorer ? 'Hide Valuation Explorer' : 'Search / Browse Valuation Guide'}
                  </button>
                </div>
                <input
                  type="text"
                  value={form.itemName}
                  onInput={(e) => {
                    setSelectedCatalogItem(null);
                    setForm((prev) => ({
                      ...prev,
                      itemName: (e.target as HTMLInputElement).value,
                      category: '',
                      isCustomItem: true,
                    }));
                  }}
                  placeholder="Pick from Valuation Guide or type any custom item…"
                  class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                {form.isCustomItem && form.itemName.trim() && (
                  <p class="text-[11px] text-slate-500 mt-1">
                    Custom item — will be saved immediately and suggested for the Valuation Guide.
                  </p>
                )}
              </div>

              {showExplorer && (
                <div class="rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <CatalogExplorer
                    items={catalog}
                    actionLabel="Select"
                    compact
                    onSelectItem={handleSelectCatalog}
                  />
                </div>
              )}

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label class="block text-xs font-semibold text-slate-700 mb-1">Condition</label>
                  <div class="grid grid-cols-3 gap-1">
                    {(['High', 'Medium', 'Custom'] as GoodsQuality[]).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => handleQualityChange(q)}
                        class={`py-1.5 rounded-lg text-xs font-semibold border transition ${
                          form.quality === q
                            ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label class="block text-xs font-semibold text-slate-700 mb-1">Quantity *</label>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    step={1}
                    value={form.quantity}
                    onInput={(e) =>
                      setForm((prev) => ({ ...prev, quantity: (e.target as HTMLInputElement).value }))
                    }
                    class="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label class="block text-xs font-semibold text-slate-700 mb-1">Unit FMV ($) *</label>
                  <input
                    type="number"
                    min={0.01}
                    max={100000}
                    step="0.01"
                    value={form.unitFmv}
                    onInput={(e) =>
                      setForm((prev) => ({ ...prev, unitFmv: (e.target as HTMLInputElement).value }))
                    }
                    class="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div class="space-y-4">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class="block text-xs font-semibold text-slate-700 mb-1">Amount ($) *</label>
                  <input
                    type="number"
                    min={0.01}
                    max={10000000}
                    step="0.01"
                    value={form.amount}
                    onInput={(e) =>
                      setForm((prev) => ({ ...prev, amount: (e.target as HTMLInputElement).value }))
                    }
                    placeholder="150.00"
                    class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label class="block text-xs font-semibold text-slate-700 mb-1">Payment Type</label>
                  <select
                    value={form.paymentType}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        paymentType: (e.target as HTMLSelectElement).value as PaymentType,
                      }))
                    }
                    class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {PAYMENT_TYPES.map((pt) => (
                      <option key={pt} value={pt}>
                        {pt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* Shared Receipt upload / link / reference (both Goods & Cash) */}
          <div class="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="text-xs font-semibold text-slate-700">
                Receipt (Upload PDF/Photo or paste link/filename)
              </label>
              <label class="inline-flex items-center gap-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 cursor-pointer transition">
                <span>{uploadingReceipt ? 'Uploading…' : 'Attach File (PDF/Image)'}</span>
                <input
                  type="file"
                  accept="application/pdf,image/jpeg,image/png,image/webp"
                  disabled={uploadingReceipt}
                  onChange={handleReceiptFileChange}
                  class="hidden"
                />
              </label>
            </div>
            {parseReceiptRef(form.receiptRef).kind === 'drive' ? (
              <div class="flex items-center justify-between gap-2 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
                <span class="truncate font-medium">
                  Attached: {parseReceiptRef(form.receiptRef).label}
                </span>
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, receiptRef: '' }))}
                  class="text-emerald-700 hover:text-rose-700 font-semibold shrink-0"
                >
                  Remove
                </button>
              </div>
            ) : (
              <input
                type="text"
                value={form.receiptRef}
                onInput={(e) =>
                  setForm((prev) => ({ ...prev, receiptRef: (e.target as HTMLInputElement).value }))
                }
                placeholder="Optional: paste a Google Drive URL or filename (e.g. 20260217_receipt.pdf)"
                class="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            )}
          </div>

          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Notes (optional)</label>
            <input
              type="text"
              value={form.notes}
              onInput={(e) =>
                setForm((prev) => ({ ...prev, notes: (e.target as HTMLInputElement).value }))
              }
              class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          {/* Footer with live total */}
          <div class="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <div>
              <span class="text-xs text-slate-500">Total Value: </span>
              <span class="text-base font-bold text-emerald-700 tabular-nums">
                {formatCurrency(liveTotal)}
              </span>
            </div>
            <div class="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                class="rounded-xl border border-slate-200 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              {!form.donationId && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => submit(true)}
                  class="rounded-xl border border-emerald-600 text-emerald-700 hover:bg-emerald-50 disabled:opacity-60 px-3.5 py-2 text-sm font-semibold"
                >
                  Save & Add Another
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={() => submit(false)}
                class="rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-4 py-2 text-sm font-semibold text-white"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
