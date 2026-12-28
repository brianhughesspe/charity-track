import { useEffect, useState } from 'preact/hooks';
import type { CatalogSuggestion, CpiPreviewResult } from '../../shared/types';
import { api } from '../api';
import { formatCurrency } from '../state';

interface AdminPanelProps {
  token: string;
  allowSignups: boolean;
  onClose: () => void;
  onAllowSignupsChanged: (enabled: boolean) => void;
  onCatalogMutated: () => void;
  onSuggestionsCountChanged: (count: number) => void;
}

export function AdminPanel({
  token,
  allowSignups,
  onClose,
  onAllowSignupsChanged,
  onCatalogMutated,
  onSuggestionsCountChanged,
}: AdminPanelProps) {
  const [signups, setSignups] = useState(allowSignups);
  const [suggestions, setSuggestions] = useState<CatalogSuggestion[]>([]);
  const [loadingSugs, setLoadingSugs] = useState(true);

  const [baseYear, setBaseYear] = useState(2025);
  const [targetYear, setTargetYear] = useState(new Date().getFullYear());
  const [manualPct, setManualPct] = useState('');
  const [excludeText, setExcludeText] = useState('Computers & Office, Electronics, Cameras & Equipment');
  const [cpiPreview, setCpiPreview] = useState<CpiPreviewResult | null>(null);
  const [cpiBusy, setCpiBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    api
      .adminListSuggestions(token)
      .then((list) => {
        setSuggestions(list);
        onSuggestionsCountChanged(list.length);
      })
      .catch((err) => {
        setStatusMsg(err instanceof Error ? err.message : 'Failed to load suggestions.');
      })
      .finally(() => setLoadingSugs(false));
  }, [token]);

  const handleToggleSignups = async (next: boolean) => {
    const prev = signups;
    setSignups(next);
    try {
      const res = await api.adminSetSignupsEnabled(token, next);
      onAllowSignupsChanged(res.allowSignups);
      setStatusMsg(`New user sign-ups ${res.allowSignups ? 'enabled' : 'paused'}.`);
    } catch (err) {
      setSignups(prev);
      setStatusMsg(err instanceof Error ? err.message : 'Failed to update sign-up setting.');
    }
  };

  const handleResolve = async (s: CatalogSuggestion, action: 'promote' | 'dismiss') => {
    try {
      await api.adminResolveSuggestion(token, s.suggestionId, action);
      const next = suggestions.filter((x) => x.suggestionId !== s.suggestionId);
      setSuggestions(next);
      onSuggestionsCountChanged(next.length);
      if (action === 'promote') {
        onCatalogMutated();
        setStatusMsg(`Promoted "${s.itemName}" to Valuation Guide.`);
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to update suggestion.');
    }
  };

  const handlePreviewCpi = async () => {
    setCpiBusy(true);
    setStatusMsg('');
    try {
      const excludes = excludeText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const pct = manualPct.trim() ? Number(manualPct.trim()) : null;
      const res = await api.adminPreviewCpiRefresh(token, baseYear, targetYear, excludes, pct);
      setCpiPreview(res);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to preview CPI-U refresh.');
    } finally {
      setCpiBusy(false);
    }
  };

  const handleApplyCpi = async () => {
    if (!cpiPreview || !cpiPreview.ok || cpiPreview.items.length === 0) return;
    setCpiBusy(true);
    try {
      const appliedYear = cpiPreview.targetYear;
      const res = await api.adminApplyCpiRefresh(token, cpiPreview.items, appliedYear);
      onCatalogMutated();
      setCpiPreview(null);
      setStatusMsg(`Updated ${res.updatedCount} Valuation Guide items with CPI-${appliedYear}.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to apply CPI-U refresh.');
    } finally {
      setCpiBusy(false);
    }
  };

  return (
    <div class="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div class="w-full max-w-3xl bg-white rounded-2xl shadow-xl border border-slate-200 max-h-[90vh] overflow-y-auto">
        <div class="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <h2 class="text-base font-bold text-slate-900">Admin Panel</h2>
          <button type="button" onClick={onClose} class="text-slate-400 hover:text-slate-700 text-lg">
            ✕
          </button>
        </div>

        <div class="p-6 space-y-6">
          {statusMsg && (
            <div class="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs text-emerald-800">
              {statusMsg}
            </div>
          )}

          {/* Access control */}
          <section class="rounded-xl border border-slate-200 p-4 flex items-center justify-between gap-4">
            <div>
              <h3 class="text-sm font-bold text-slate-900">Allow New Sign-ups</h3>
              <p class="text-xs text-slate-500">
                Master kill-switch. When off, existing users can still sign in, but new Google
                accounts are blocked.
              </p>
            </div>
            <label class="inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={signups}
                onChange={(e) => handleToggleSignups((e.target as HTMLInputElement).checked)}
                class="w-5 h-5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
            </label>
          </section>

          {/* Suggested items */}
          <section class="space-y-3">
            <h3 class="text-sm font-bold text-slate-900">
              Suggested Custom Items ({suggestions.length})
            </h3>
            {loadingSugs ? (
              <p class="text-xs text-slate-500">Loading suggestions…</p>
            ) : suggestions.length === 0 ? (
              <p class="text-xs text-slate-500">No pending custom item suggestions.</p>
            ) : (
              <div class="rounded-xl border border-slate-200 divide-y divide-slate-100">
                {suggestions.map((s) => (
                  <div key={s.suggestionId} class="flex items-center justify-between gap-3 px-4 py-3">
                    <div class="min-w-0">
                      <div class="text-sm font-semibold text-slate-900">{s.itemName}</div>
                      <div class="text-xs text-slate-500">
                        {s.suggestedCategory} · High {formatCurrency(s.suggestedHigh)} / Med{' '}
                        {formatCurrency(s.suggestedMedium)} · Donated {s.timesDonated}×
                      </div>
                    </div>
                    <div class="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleResolve(s, 'dismiss')}
                        class="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        Dismiss
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResolve(s, 'promote')}
                        class="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1 text-xs font-semibold text-white"
                      >
                        Promote
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Annual CPI-U Inflation Refresh */}
          <section class="rounded-xl border border-slate-200 p-4 space-y-3">
            <div>
              <h3 class="text-sm font-bold text-slate-900">Annual CPI-U Valuation Refresh</h3>
              <p class="text-xs text-slate-500">
                Fetches BLS CPI-U inflation (or uses a manual % override) and previews upward-only
                MAX updates before writing.
              </p>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Base Year</label>
                <input
                  type="number"
                  value={baseYear}
                  onInput={(e) => setBaseYear(Number((e.target as HTMLInputElement).value))}
                  class="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Target Year</label>
                <input
                  type="number"
                  value={targetYear}
                  onInput={(e) => setTargetYear(Number((e.target as HTMLInputElement).value))}
                  class="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">
                  Manual % Override (optional)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={manualPct}
                  onInput={(e) => setManualPct((e.target as HTMLInputElement).value)}
                  placeholder="e.g. 3.2"
                  class="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                />
              </div>
            </div>

            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">
                Exclude Categories (comma-separated)
              </label>
              <input
                type="text"
                value={excludeText}
                onInput={(e) => setExcludeText((e.target as HTMLInputElement).value)}
                class="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
              />
            </div>

            <div class="flex items-center gap-2">
              <button
                type="button"
                disabled={cpiBusy}
                onClick={handlePreviewCpi}
                class="rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                {cpiBusy ? 'Working…' : 'Preview CPI-U Update'}
              </button>
              {cpiPreview?.ok && cpiPreview.items.length > 0 && (
                <button
                  type="button"
                  disabled={cpiBusy}
                  onClick={handleApplyCpi}
                  class="rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-3.5 py-1.5 text-xs font-semibold text-white"
                >
                  Apply to {cpiPreview.affectedCount} Items (+{cpiPreview.pctIncrease}%)
                </button>
              )}
            </div>

            {cpiPreview && !cpiPreview.ok && (
              <div class="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
                {cpiPreview.errorMessage}
              </div>
            )}

            {cpiPreview?.ok && (
              <div class="text-xs text-slate-600">
                Preview ({cpiPreview.source.toUpperCase()} +{cpiPreview.pctIncrease}%):{' '}
                <strong>{cpiPreview.affectedCount}</strong> items will increase.
                {cpiPreview.items.length > 0 && (
                  <div class="mt-2 max-h-40 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                    {cpiPreview.items.slice(0, 25).map((item) => (
                      <div key={item.rowIndex} class="flex justify-between px-3 py-1.5">
                        <span class="truncate pr-2">{item.item}</span>
                        <span class="tabular-nums shrink-0">
                          {formatCurrency(item.currentHigh)} →{' '}
                          <strong class="text-emerald-700">{formatCurrency(item.proposedHigh)}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
