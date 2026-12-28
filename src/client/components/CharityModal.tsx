import { useState } from 'preact/hooks';
import type { CharityDefaultType, CharityInput, CharityRecord, IrsCharitySummary } from '../../shared/types';
import { api } from '../api';

interface CharityModalProps {
  token: string;
  initial?: CharityRecord | null;
  onClose: () => void;
  onSaved: (charity: CharityRecord) => void;
}

export function CharityModal({ token, initial, onClose, onSaved }: CharityModalProps) {
  const [name, setName] = useState(initial?.name || '');
  const [address, setAddress] = useState(initial?.address || '');
  const [ein, setEin] = useState(initial?.ein || '');
  const [defaultType, setDefaultType] = useState<CharityDefaultType>(initial?.defaultType || 'both');

  const [irsQuery, setIrsQuery] = useState('');
  const [irsState, setIrsState] = useState('');
  const [irsResults, setIrsResults] = useState<IrsCharitySummary[]>([]);
  const [irsLoading, setIrsLoading] = useState(false);
  const [irsNote, setIrsNote] = useState('');

  const [saving, setSaving] = useState(false);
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

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const payload: CharityInput = {
        ...(initial?.charityId ? { charityId: initial.charityId } : {}),
        name: name.trim(),
        address: address.trim(),
        ein: ein.trim(),
        defaultType,
      };
      const saved = await api.charitySave(token, payload);
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save charity.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div class="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div class="w-full max-w-lg bg-white rounded-2xl shadow-xl border border-slate-200 max-h-[90vh] overflow-y-auto">
        <div class="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <h2 class="text-base font-bold text-slate-900">
            {initial ? 'Edit Charity' : 'Add Charity'}
          </h2>
          <button type="button" onClick={onClose} class="text-slate-400 hover:text-slate-700 text-lg">
            ✕
          </button>
        </div>

        <div class="p-6 space-y-5">
          {/* ProPublica IRS 501(c)(3) lookup */}
          <div class="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2.5">
            <div class="text-xs font-semibold text-slate-700">
              Search US 501(c)(3) Database (ProPublica / IRS)
            </div>
            <div class="flex gap-2">
              <input
                type="text"
                value={irsQuery}
                onInput={(e) => setIrsQuery((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleIrsSearch())}
                placeholder="e.g. Salvation Army, Red Cross…"
                class="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <input
                type="text"
                value={irsState}
                maxLength={2}
                onInput={(e) => setIrsState((e.target as HTMLInputElement).value.toUpperCase())}
                placeholder="ST"
                class="w-14 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-center uppercase focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <button
                type="button"
                disabled={irsLoading}
                onClick={handleIrsSearch}
                class="rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white px-3 py-1.5 text-xs font-semibold"
              >
                {irsLoading ? '…' : 'Search IRS'}
              </button>
            </div>
            {irsNote && <div class="text-xs text-slate-600">{irsNote}</div>}
            {irsResults.length > 0 && (
              <div class="max-h-44 overflow-y-auto rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
                {irsResults.map((r) => (
                  <button
                    key={r.rawEin}
                    type="button"
                    onClick={() => handlePickIrs(r)}
                    class="w-full text-left px-3 py-2 hover:bg-emerald-50 transition"
                  >
                    <div class="text-xs font-semibold text-slate-900">{r.name}</div>
                    <div class="text-[11px] text-slate-500">
                      EIN {r.ein} · {[r.city, r.state].filter(Boolean).join(', ')}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <form onSubmit={handleSubmit} class="space-y-4">
            {error && (
              <div class="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
                {error}
              </div>
            )}

            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Charity Name *</label>
              <input
                type="text"
                required
                value={name}
                onInput={(e) => setName((e.target as HTMLInputElement).value)}
                class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">
                Address (Branch or HQ)
              </label>
              <input
                type="text"
                value={address}
                onInput={(e) => setAddress((e.target as HTMLInputElement).value)}
                placeholder="2270 N Clybourn Ave, Chicago, IL 60614"
                class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">EIN (optional)</label>
                <input
                  type="text"
                  value={ein}
                  onInput={(e) => setEin((e.target as HTMLInputElement).value)}
                  placeholder="XX-XXXXXXX"
                  class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Default Type</label>
                <select
                  value={defaultType}
                  onChange={(e) =>
                    setDefaultType((e.target as HTMLSelectElement).value as CharityDefaultType)
                  }
                  class="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="both">Goods & Cash</option>
                  <option value="goods">Goods</option>
                  <option value="cash">Cash</option>
                </select>
              </div>
            </div>

            <div class="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                class="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                class="rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-4 py-2 text-sm font-semibold text-white"
              >
                {saving ? 'Saving…' : 'Save Charity'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
