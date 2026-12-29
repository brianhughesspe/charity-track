import { useEffect, useState } from 'preact/hooks';
import type { CatalogSuggestion, CpiPreviewResult } from '../../shared/types';
import { useScrollLock } from '../hooks';
import { api } from '../api';
import { formatCurrency } from '../state';
import { ui } from '../ui';
import { IconClose } from './Icons';
import { Switch } from './Switch';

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
  useScrollLock(true);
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
    setSuggestions((cur) => {
      const next = cur.filter((x) => x.suggestionId !== s.suggestionId);
      onSuggestionsCountChanged(next.length);
      return next;
    });
    setStatusMsg(
      action === 'promote'
        ? `Promoting "${s.itemName}" to Valuation Guide…`
        : `Dismissed "${s.itemName}".`
    );
    try {
      await api.adminResolveSuggestion(token, s.suggestionId, action);
      if (action === 'promote') {
        onCatalogMutated();
        setStatusMsg(`Promoted "${s.itemName}" to Valuation Guide.`);
      }
    } catch (err) {
      setSuggestions((cur) => {
        if (cur.some((x) => x.suggestionId === s.suggestionId)) return cur;
        const restored = [s, ...cur];
        onSuggestionsCountChanged(restored.length);
        return restored;
      });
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
    <div class={ui.modalBackdrop}>
      <div class={`${ui.modalPanel} max-w-3xl`}>
        <div class={ui.modalHeader}>
          <h2 class="text-base font-bold text-slate-900 dark:text-slate-100">Admin Panel</h2>
          <button type="button" onClick={onClose} aria-label="Close" class={ui.btnGhost}>
            <IconClose />
          </button>
        </div>

        <div class={`${ui.modalBody} space-y-6`}>
          {statusMsg && <div class={ui.alertSuccess}>{statusMsg}</div>}

          {/* Access control */}
          <section class={`${ui.surfaceSubtle} p-4 flex items-center justify-between gap-4`}>
            <div>
              <h3 class="text-sm font-bold text-slate-900 dark:text-slate-100">
                Allow New Sign-ups
              </h3>
              <p class="text-xs text-slate-500 dark:text-slate-400">
                Master kill-switch. When off, existing users can still sign in, but new Google
                accounts are blocked.
              </p>
            </div>
            <Switch
              checked={signups}
              onChange={handleToggleSignups}
              label="Allow new sign-ups"
            />
          </section>

          {/* Suggested items */}
          <section class="space-y-3">
            <h3 class="text-sm font-bold text-slate-900 dark:text-slate-100">
              Suggested Custom Items ({suggestions.length})
            </h3>
            {loadingSugs ? (
              <p class={`text-xs ${ui.textMuted}`}>Loading suggestions…</p>
            ) : suggestions.length === 0 ? (
              <p class={`text-xs ${ui.textMuted}`}>No pending custom item suggestions.</p>
            ) : (
              <div class={`rounded-xl border border-slate-200 dark:border-slate-800 ${ui.divider}`}>
                {suggestions.map((s) => (
                  <div key={s.suggestionId} class="flex items-center justify-between gap-3 px-4 py-3">
                    <div class="min-w-0">
                      <div class="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {s.itemName}
                      </div>
                      <div class={`text-xs ${ui.textMuted}`}>
                        {s.suggestedCategory} · High {formatCurrency(s.suggestedHigh)} / Med{' '}
                        {formatCurrency(s.suggestedMedium)} · Donated {s.timesDonated}×
                      </div>
                    </div>
                    <div class="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleResolve(s, 'dismiss')}
                        class={`${ui.btnSecondary} !px-2.5 !py-1 !text-xs`}
                      >
                        Dismiss
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResolve(s, 'promote')}
                        class={`${ui.btnPrimary} !px-3 !py-1 !text-xs`}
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
          <section class={`${ui.surfaceSubtle} p-4 space-y-3`}>
            <div>
              <h3 class="text-sm font-bold text-slate-900 dark:text-slate-100">
                Annual CPI-U Valuation Refresh
              </h3>
              <p class={`text-xs ${ui.textMuted}`}>
                Fetches BLS CPI-U inflation (or uses a manual % override) and previews upward-only
                MAX updates before writing.
              </p>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label class={ui.label}>Base Year</label>
                <input
                  type="number"
                  value={baseYear}
                  onInput={(e) => setBaseYear(Number((e.target as HTMLInputElement).value))}
                  class={`${ui.input} !py-1.5 !text-xs`}
                />
              </div>
              <div>
                <label class={ui.label}>Target Year</label>
                <input
                  type="number"
                  value={targetYear}
                  onInput={(e) => setTargetYear(Number((e.target as HTMLInputElement).value))}
                  class={`${ui.input} !py-1.5 !text-xs`}
                />
              </div>
              <div>
                <label class={ui.label}>Manual % Override (optional)</label>
                <input
                  type="number"
                  step="0.1"
                  value={manualPct}
                  onInput={(e) => setManualPct((e.target as HTMLInputElement).value)}
                  placeholder="e.g. 3.2"
                  class={`${ui.input} !py-1.5 !text-xs`}
                />
              </div>
            </div>

            <div>
              <label class={ui.label}>Exclude Categories (comma-separated)</label>
              <input
                type="text"
                value={excludeText}
                onInput={(e) => setExcludeText((e.target as HTMLInputElement).value)}
                class={`${ui.input} !py-1.5 !text-xs`}
              />
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={cpiBusy}
                onClick={handlePreviewCpi}
                class={`${ui.btnSecondary} !px-3.5 !py-1.5 !text-xs`}
              >
                {cpiBusy ? 'Working…' : 'Preview CPI-U Update'}
              </button>
              {cpiPreview?.ok && cpiPreview.items.length > 0 && (
                <button
                  type="button"
                  disabled={cpiBusy}
                  onClick={handleApplyCpi}
                  class={`${ui.btnPrimary} !px-3.5 !py-1.5 !text-xs`}
                >
                  Apply to {cpiPreview.affectedCount} Items (+{cpiPreview.pctIncrease}%)
                </button>
              )}
            </div>

            {cpiPreview && !cpiPreview.ok && (
              <div class="rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                {cpiPreview.errorMessage}
              </div>
            )}

            {cpiPreview?.ok && (
              <div class={`text-xs ${ui.textSecondary}`}>
                Preview ({cpiPreview.source.toUpperCase()} +{cpiPreview.pctIncrease}%):{' '}
                <strong class="text-slate-900 dark:text-slate-100">{cpiPreview.affectedCount}</strong>{' '}
                items will increase.
                {cpiPreview.items.length > 0 && (
                  <div class={`mt-2 max-h-40 overflow-y-auto overscroll-contain rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ${ui.divider}`}>
                    {cpiPreview.items.slice(0, 25).map((item) => (
                      <div key={item.rowIndex} class="flex justify-between px-3 py-1.5">
                        <span class="truncate pr-2">{item.item}</span>
                        <span class="tabular-nums shrink-0">
                          {formatCurrency(item.currentHigh)} →{' '}
                          <strong class={ui.textAccent}>{formatCurrency(item.proposedHigh)}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>

        <div class={`${ui.modalFooter} flex justify-end`}>
          <button type="button" onClick={onClose} class={ui.btnSecondary}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
