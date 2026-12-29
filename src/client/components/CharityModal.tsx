import { useState } from 'preact/hooks';
import type { CharityDefaultType, CharityInput, CharityRecord, IrsCharitySummary } from '../../shared/types';
import { validateCharityInput } from '../../shared/validation';
import { useScrollLock } from '../hooks';
import { api } from '../api';
import { ui } from '../ui';
import { IconClose } from './Icons';

interface CharityModalProps {
  token: string;
  initial?: CharityRecord | null;
  nested?: boolean;
  onClose: () => void;
  onSubmitCharity: (payload: CharityInput) => void;
}

export function CharityModal({
  token,
  initial,
  nested = false,
  onClose,
  onSubmitCharity,
}: CharityModalProps) {
  useScrollLock(true);
  const [name, setName] = useState(initial?.name || '');
  const [address, setAddress] = useState(initial?.address || '');
  const [ein, setEin] = useState(initial?.ein || '');
  const [defaultType, setDefaultType] = useState<CharityDefaultType>(initial?.defaultType || 'both');

  const [irsQuery, setIrsQuery] = useState('');
  const [irsState, setIrsState] = useState('');
  const [irsResults, setIrsResults] = useState<IrsCharitySummary[]>([]);
  const [irsLoading, setIrsLoading] = useState(false);
  const [irsNote, setIrsNote] = useState('');

  const [error, setError] = useState('');

  const handleIrsSearch = async () => {
    if (irsQuery.trim().length < 2) return;
    setIrsLoading(true);
    setIrsNote('');
    try {
      const res = await api.charityLookupIrs(token, irsQuery, irsState);
      if (!res.ok) {
        setIrsResults([]);
        setIrsNote(res.fallbackMessage || 'IRS lookup unavailable. Enter details manually below.');
      } else {
        setIrsResults(res.results);
        if (res.results.length === 0) {
          setIrsNote('No 501(c)(3) matches found. Try a broader name or enter manually below.');
        }
      }
    } catch {
      setIrsNote('IRS lookup unavailable right now. You can still enter details manually.');
    } finally {
      setIrsLoading(false);
    }
  };

  const handlePickIrs = async (item: IrsCharitySummary) => {
    setName(item.name);
    setEin(item.ein);
    setAddress([item.city, item.state].filter(Boolean).join(', '));
    setIrsResults([]);
    setIrsNote('Loading full IRS address…');
    try {
      const detail = await api.charityGetIrsDetail(token, item.rawEin);
      if (detail.ok && detail.detail) {
        setName(detail.detail.name || item.name);
        setEin(detail.detail.ein || item.ein);
        if (detail.detail.fullAddress) setAddress(detail.detail.fullAddress);
        setIrsNote('Auto-filled from IRS 501(c)(3) records (editable if using a local branch address).');
      } else {
        setIrsNote(detail.fallbackMessage || 'Auto-filled basic details; you can edit the address below.');
      }
    } catch {
      setIrsNote('Auto-filled basic details; you can edit the address below.');
    }
  };

  const handleSubmit = (e: Event) => {
    e.preventDefault();
    setError('');
    const rawPayload: CharityInput = {
      ...(initial?.charityId ? { charityId: initial.charityId } : {}),
      name: name.trim(),
      address: address.trim(),
      ein: ein.trim(),
      defaultType,
    };
    const validated = validateCharityInput(rawPayload);
    if (!validated.valid) {
      setError(validated.errors.join(' '));
      return;
    }
    onSubmitCharity(validated.sanitized);
  };

  return (
    <div
      class={nested ? ui.modalBackdropNested : ui.modalBackdrop}
      role="dialog"
      aria-modal="true"
      aria-labelledby="charity-modal-title"
    >
      <div class={`${ui.modalPanel} max-w-lg`}>
        <div class={ui.modalHeader}>
          <h2 id="charity-modal-title" class="text-base font-bold text-slate-900 dark:text-slate-100">
            {initial ? 'Edit Charity' : 'Add Charity'}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" class={ui.btnGhost}>
            <IconClose />
          </button>
        </div>

        <div class={`${ui.modalBody} space-y-5`}>
          {/* ProPublica IRS 501(c)(3) lookup */}
          <div class={`${ui.surfaceSubtle} p-3.5 space-y-2.5`}>
            <div class="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Search US 501(c)(3) Database (ProPublica / IRS)
            </div>
            <div class="flex gap-2">
              <input
                type="text"
                value={irsQuery}
                onInput={(e) => setIrsQuery((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleIrsSearch())}
                placeholder="e.g. Salvation Army, Red Cross…"
                class={`${ui.input} !py-1.5 !text-xs flex-1`}
              />
              <input
                type="text"
                value={irsState}
                maxLength={2}
                onInput={(e) => setIrsState((e.target as HTMLInputElement).value.toUpperCase())}
                placeholder="ST"
                class={`${ui.input} !w-14 !px-2 !py-1.5 !text-xs text-center uppercase`}
              />
              <button
                type="button"
                disabled={irsLoading}
                onClick={handleIrsSearch}
                class={`${ui.btnPrimary} !px-3 !py-1.5 !text-xs shrink-0`}
              >
                {irsLoading ? '…' : 'Search IRS'}
              </button>
            </div>
            {irsNote && <div class={`text-xs ${ui.textSecondary}`}>{irsNote}</div>}
            {irsResults.length > 0 && (
              <div class={`max-h-44 overflow-y-auto overscroll-contain rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ${ui.divider}`}>
                {irsResults.map((r) => (
                  <button
                    key={r.rawEin}
                    type="button"
                    onClick={() => handlePickIrs(r)}
                    class="w-full text-left px-3 py-2 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 transition"
                  >
                    <div class="text-xs font-semibold text-slate-900 dark:text-slate-100">{r.name}</div>
                    <div class="text-[11px] text-slate-500 dark:text-slate-400">
                      EIN {r.ein} · {[r.city, r.state].filter(Boolean).join(', ')}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <form id="charity-modal-form" onSubmit={handleSubmit} class="space-y-4">
            {error && <div class={ui.alertError}>{error}</div>}

            <div>
              <label class={ui.label}>Charity Name *</label>
              <input
                type="text"
                required
                value={name}
                onInput={(e) => setName((e.target as HTMLInputElement).value)}
                class={ui.input}
              />
            </div>

            <div>
              <label class={ui.label}>Address (Branch or HQ)</label>
              <input
                type="text"
                value={address}
                onInput={(e) => setAddress((e.target as HTMLInputElement).value)}
                placeholder="2270 N Clybourn Ave, Chicago, IL 60614"
                class={ui.input}
              />
            </div>

            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class={ui.label}>EIN (optional)</label>
                <input
                  type="text"
                  value={ein}
                  onInput={(e) => setEin((e.target as HTMLInputElement).value)}
                  placeholder="XX-XXXXXXX"
                  class={ui.input}
                />
              </div>
              <div>
                <label class={ui.label}>Default Type</label>
                <select
                  value={defaultType}
                  onChange={(e) =>
                    setDefaultType((e.target as HTMLSelectElement).value as CharityDefaultType)
                  }
                  class={`${ui.select} w-full`}
                >
                  <option value="both">Goods & Cash</option>
                  <option value="goods">Goods</option>
                  <option value="cash">Cash</option>
                </select>
              </div>
            </div>
          </form>
        </div>

        <div class={`${ui.modalFooter} flex justify-end gap-2`}>
          <button type="button" onClick={onClose} class={ui.btnSecondary}>
            Cancel
          </button>
          <button type="submit" form="charity-modal-form" class={ui.btnPrimary}>
            Save Charity
          </button>
        </div>
      </div>
    </div>
  );
}
