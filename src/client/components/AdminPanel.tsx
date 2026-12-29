import { useEffect, useMemo, useState } from 'preact/hooks';
import type {
  CatalogItem,
  CatalogSuggestion,
  CpiPreviewResult,
  PromoteSuggestionPayload,
} from '../../shared/types';
import {
  buildCatalogTree,
  normalizeCatalogPath,
  suggestDisplayCategory,
} from '../../shared/catalogTree';
import {
  buildPromotePayload,
  getSubOptionsAtPath,
  hasActiveCatalogDuplicate,
  inferDefaultCatalogPlacement,
  NEW_OPTION_SENTINEL,
  type CatalogPromoteDraft,
} from '../catalogPromote';
import { useScrollLock } from '../hooks';
import { api } from '../api';
import { formatCurrency } from '../state';
import { ui } from '../ui';
import { CurrencyInput } from './CurrencyInput';
import { IconClose } from './Icons';
import { Switch } from './Switch';

interface AdminPanelProps {
  token: string;
  allowSignups: boolean;
  catalog: CatalogItem[];
  onClose: () => void;
  onAllowSignupsChanged: (enabled: boolean) => void;
  onCatalogMutated: () => void;
  onSuggestionsCountChanged: (count: number) => void;
}

export function AdminPanel({
  token,
  allowSignups,
  catalog,
  onClose,
  onAllowSignupsChanged,
  onCatalogMutated,
  onSuggestionsCountChanged,
}: AdminPanelProps) {
  useScrollLock(true);
  const [signups, setSignups] = useState(allowSignups);
  const [suggestions, setSuggestions] = useState<CatalogSuggestion[]>([]);
  const [loadingSugs, setLoadingSugs] = useState(true);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [promoteDraft, setPromoteDraft] = useState<CatalogPromoteDraft | null>(null);
  const [promoteError, setPromoteError] = useState('');
  const [promotingBusy, setPromotingBusy] = useState(false);
  const [reloadingCache, setReloadingCache] = useState(false);

  const [baseYear, setBaseYear] = useState(2025);
  const [targetYear, setTargetYear] = useState(new Date().getFullYear());
  const [manualPct, setManualPct] = useState('');
  const [excludeText, setExcludeText] = useState('Electronics, Computers & Office');
  const [cpiPreview, setCpiPreview] = useState<CpiPreviewResult | null>(null);
  const [cpiBusy, setCpiBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [statusKind, setStatusKind] = useState<'success' | 'error'>('success');

  const setStatus = (msg: string, kind: 'success' | 'error' = 'success') => {
    setStatusKind(kind);
    setStatusMsg(msg);
  };

  const catalogTree = useMemo(() => buildCatalogTree(catalog), [catalog]);

  useEffect(() => {
    api
      .adminListSuggestions(token)
      .then((list) => {
        setSuggestions(list);
        onSuggestionsCountChanged(list.length);
      })
      .catch((err) => {
        setStatus(err instanceof Error ? err.message : 'Failed to load suggestions.', 'error');
      })
      .finally(() => setLoadingSugs(false));
  }, [token]);

  const handleToggleSignups = async (next: boolean) => {
    const prev = signups;
    setSignups(next);
    try {
      const res = await api.adminSetSignupsEnabled(token, next);
      onAllowSignupsChanged(res.allowSignups);
      setStatus(`New user sign-ups ${res.allowSignups ? 'enabled' : 'paused'}.`, 'success');
    } catch (err) {
      setSignups(prev);
      setStatus(err instanceof Error ? err.message : 'Failed to update sign-up setting.', 'error');
    }
  };

  const handleReloadCatalogCache = async () => {
    setReloadingCache(true);
    setStatusMsg('');
    try {
      const res = await api.adminReloadCatalogCache(token);
      onCatalogMutated();
      setStatus(
        `Reloaded ${res.activeCount} active Valuation Guide item${res.activeCount === 1 ? '' : 's'} from Sheet.`,
        'success'
      );
    } catch (err) {
      setStatus(
        err instanceof Error ? err.message : 'Failed to reload Valuation Guide cache.',
        'error'
      );
    } finally {
      setReloadingCache(false);
    }
  };

  const openPromoteEditor = (s: CatalogSuggestion) => {
    if (promotingBusy) return;
    const draft = inferDefaultCatalogPlacement(catalog, s);
    setPromotingId(s.suggestionId);
    setPromoteDraft(draft);
    setPromoteError('');
  };

  const closePromoteEditor = () => {
    if (promotingBusy) return;
    setPromotingId(null);
    setPromoteDraft(null);
    setPromoteError('');
  };

  const handleResolve = async (
    s: CatalogSuggestion,
    action: 'promote' | 'dismiss',
    payload?: PromoteSuggestionPayload
  ) => {
    if (action === 'promote') {
      setPromotingBusy(true);
      setPromoteError('');
      try {
        await api.adminResolveSuggestion(token, s.suggestionId, 'promote', payload);
        setSuggestions((cur) => {
          const next = cur.filter((x) => x.suggestionId !== s.suggestionId);
          onSuggestionsCountChanged(next.length);
          return next;
        });
        setPromotingId(null);
        setPromoteDraft(null);
        setPromoteError('');
        onCatalogMutated();
        setStatus(`Promoted "${payload?.itemName || s.itemName}" to Valuation Guide.`, 'success');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to promote suggestion.';
        setPromoteError(msg);
        setStatus(msg, 'error');
      } finally {
        setPromotingBusy(false);
      }
      return;
    }

    setSuggestions((cur) => {
      const next = cur.filter((x) => x.suggestionId !== s.suggestionId);
      onSuggestionsCountChanged(next.length);
      return next;
    });
    if (promotingId === s.suggestionId) closePromoteEditor();
    setStatus(`Dismissed "${s.itemName}".`, 'success');
    try {
      await api.adminResolveSuggestion(token, s.suggestionId, 'dismiss');
    } catch (err) {
      setSuggestions((cur) => {
        if (cur.some((x) => x.suggestionId === s.suggestionId)) return cur;
        const restored = [s, ...cur];
        onSuggestionsCountChanged(restored.length);
        return restored;
      });
      setStatus(err instanceof Error ? err.message : 'Failed to dismiss suggestion.', 'error');
    }
  };

  const handleConfirmPromote = (s: CatalogSuggestion) => {
    if (!promoteDraft) return;
    setPromoteError('');
    const result = buildPromotePayload(promoteDraft);
    if (!result.valid) {
      setPromoteError(result.error);
      return;
    }
    void handleResolve(s, 'promote', result.payload);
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
      setStatus(err instanceof Error ? err.message : 'Failed to preview CPI-U refresh.', 'error');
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
      setStatus(`Updated ${res.updatedCount} Valuation Guide items with CPI-${appliedYear}.`, 'success');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Failed to apply CPI-U refresh.', 'error');
    } finally {
      setCpiBusy(false);
    }
  };

  const renderPromoteForm = (s: CatalogSuggestion, draft: CatalogPromoteDraft) => {
    const topCats = getSubOptionsAtPath(catalogTree, []);
    const resolvedCat =
      draft.category === NEW_OPTION_SENTINEL ? draft.newCategory.trim() : draft.category;
    const sub1Opts =
      draft.category && draft.category !== NEW_OPTION_SENTINEL
        ? getSubOptionsAtPath(catalogTree, [draft.category])
        : [];
    const resolvedSub1 = draft.sub1 === NEW_OPTION_SENTINEL ? draft.newSub1.trim() : draft.sub1;
    const sub2Opts =
      draft.category !== NEW_OPTION_SENTINEL && draft.sub1 && draft.sub1 !== NEW_OPTION_SENTINEL
        ? getSubOptionsAtPath(catalogTree, [draft.category, draft.sub1])
        : [];
    const resolvedSub2 = draft.sub2 === NEW_OPTION_SENTINEL ? draft.newSub2.trim() : draft.sub2;

    const previewPath = normalizeCatalogPath(
      resolvedCat,
      resolvedSub1,
      resolvedSub1 ? resolvedSub2 : '',
      ''
    );

    const isDuplicate = hasActiveCatalogDuplicate(catalog, draft.displayCategory, draft.itemName);

    const withAutoDisplay = (
      prev: CatalogPromoteDraft,
      next: Partial<CatalogPromoteDraft>
    ): CatalogPromoteDraft => {
      const merged = { ...prev, ...next };
      if (merged.displayCategoryTouched) return merged;
      const nextCat =
        merged.category === NEW_OPTION_SENTINEL ? merged.newCategory.trim() : merged.category;
      const nextSub1 =
        merged.sub1 === NEW_OPTION_SENTINEL ? merged.newSub1.trim() : merged.sub1;
      const nextSub2 = nextSub1
        ? merged.sub2 === NEW_OPTION_SENTINEL
          ? merged.newSub2.trim()
          : merged.sub2
        : '';
      return {
        ...merged,
        displayCategory: suggestDisplayCategory(nextCat, nextSub1, nextSub2),
      };
    };

    return (
      <div class={`${ui.surfaceSubtle} p-3.5 mt-2.5 space-y-3`}>
        {promoteError && <div class={ui.alertError}>{promoteError}</div>}
        {isDuplicate && (
          <div class="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            An active item named <strong>{draft.itemName.trim()}</strong> already exists under{' '}
            <strong>{draft.displayCategory.trim()}</strong>. Rename or choose a different Display
            Category to avoid duplicates.
          </div>
        )}

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class={ui.label}>Item Name *</label>
            <input
              type="text"
              value={draft.itemName}
              onInput={(e) =>
                setPromoteDraft((prev) =>
                  prev ? { ...prev, itemName: (e.target as HTMLInputElement).value } : prev
                )
              }
              class={`${ui.input} !py-1.5 !text-xs`}
            />
          </div>

          <div>
            <label class={ui.label}>Display Category *</label>
            <input
              type="text"
              value={draft.displayCategory}
              onInput={(e) =>
                setPromoteDraft((prev) =>
                  prev
                    ? {
                        ...prev,
                        displayCategory: (e.target as HTMLInputElement).value,
                        displayCategoryTouched: true,
                      }
                    : prev
                )
              }
              placeholder="e.g. Men's Clothing, Bedding & Linens"
              class={`${ui.input} !py-1.5 !text-xs`}
            />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Category */}
          <div class="space-y-1.5">
            <label class={ui.label}>Category *</label>
            <select
              value={draft.category}
              onChange={(e) => {
                const val = (e.target as HTMLSelectElement).value;
                setPromoteDraft((prev) =>
                  prev
                    ? withAutoDisplay(prev, {
                        category: val,
                        sub1: '',
                        newSub1: '',
                        sub2: '',
                        newSub2: '',
                      })
                    : prev
                );
              }}
              class={`${ui.select} w-full !py-1.5 !text-xs`}
            >
              <option value="">Select category…</option>
              {topCats.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
              <option value={NEW_OPTION_SENTINEL}>+ New category…</option>
            </select>
            {draft.category === NEW_OPTION_SENTINEL && (
              <input
                type="text"
                value={draft.newCategory}
                onInput={(e) =>
                  setPromoteDraft((prev) =>
                    prev
                      ? withAutoDisplay(prev, {
                          newCategory: (e.target as HTMLInputElement).value,
                        })
                      : prev
                  )
                }
                placeholder="Enter new category name"
                class={`${ui.input} !py-1.5 !text-xs`}
              />
            )}
          </div>

          {/* Subcategory 1 */}
          <div class="space-y-1.5">
            <label class={ui.label}>Subcategory 1 (optional)</label>
            <select
              disabled={!resolvedCat}
              value={draft.sub1}
              onChange={(e) => {
                const val = (e.target as HTMLSelectElement).value;
                setPromoteDraft((prev) =>
                  prev
                    ? withAutoDisplay(prev, {
                        sub1: val,
                        sub2: '',
                        newSub2: '',
                      })
                    : prev
                );
              }}
              class={`${ui.select} w-full !py-1.5 !text-xs`}
            >
              <option value="">(None)</option>
              {sub1Opts.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
              <option value={NEW_OPTION_SENTINEL}>+ New subcategory…</option>
            </select>
            {draft.sub1 === NEW_OPTION_SENTINEL && (
              <input
                type="text"
                value={draft.newSub1}
                onInput={(e) =>
                  setPromoteDraft((prev) =>
                    prev
                      ? withAutoDisplay(prev, { newSub1: (e.target as HTMLInputElement).value })
                      : prev
                  )
                }
                placeholder="Enter subcategory 1"
                class={`${ui.input} !py-1.5 !text-xs`}
              />
            )}
          </div>

          {/* Subcategory 2 (shown when Sub1 is chosen) */}
          {resolvedSub1 && (
            <div class="space-y-1.5">
              <label class={ui.label}>Subcategory 2 (optional)</label>
              <select
                value={draft.sub2}
                onChange={(e) => {
                  const val = (e.target as HTMLSelectElement).value;
                  setPromoteDraft((prev) =>
                    prev ? withAutoDisplay(prev, { sub2: val }) : prev
                  );
                }}
                class={`${ui.select} w-full !py-1.5 !text-xs`}
              >
                <option value="">(None)</option>
                {sub2Opts.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
                <option value={NEW_OPTION_SENTINEL}>+ New subcategory…</option>
              </select>
              {draft.sub2 === NEW_OPTION_SENTINEL && (
                <input
                  type="text"
                  value={draft.newSub2}
                  onInput={(e) =>
                    setPromoteDraft((prev) =>
                      prev
                        ? withAutoDisplay(prev, {
                            newSub2: (e.target as HTMLInputElement).value,
                          })
                        : prev
                    )
                  }
                  placeholder="Enter subcategory 2"
                  class={`${ui.input} !py-1.5 !text-xs`}
                />
              )}
            </div>
          )}
        </div>

        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class={ui.label}>High FMV *</label>
            <CurrencyInput
              value={draft.highValueStr}
              onValueChange={(next) =>
                setPromoteDraft((prev) => (prev ? { ...prev, highValueStr: next } : prev))
              }
              ariaLabel="Promoted High FMV"
              class="!py-1.5 !text-xs"
            />
          </div>
          <div>
            <label class={ui.label}>Medium FMV *</label>
            <CurrencyInput
              value={draft.mediumValueStr}
              onValueChange={(next) =>
                setPromoteDraft((prev) => (prev ? { ...prev, mediumValueStr: next } : prev))
              }
              ariaLabel="Promoted Medium FMV"
              class="!py-1.5 !text-xs"
            />
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div class={`text-xs ${ui.textSecondary}`}>
            Path:{' '}
            <strong class="text-slate-900 dark:text-slate-100">
              {previewPath.length > 0 ? previewPath.join(' › ') : 'Select a category'}
            </strong>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              disabled={promotingBusy}
              onClick={closePromoteEditor}
              class={`${ui.btnSecondary} !px-2.5 !py-1 !text-xs`}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={promotingBusy}
              onClick={() => handleConfirmPromote(s)}
              class={`${ui.btnPrimary} !px-3 !py-1 !text-xs`}
            >
              {promotingBusy ? 'Promoting…' : 'Confirm & Promote'}
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      class={ui.modalBackdrop}
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-panel-title"
    >
      <div class={`${ui.modalPanel} max-w-3xl`}>
        <div class={ui.modalHeader}>
          <h2 id="admin-panel-title" class="text-base font-bold text-slate-900 dark:text-slate-100">
            Admin Panel
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" class={ui.btnGhost}>
            <IconClose />
          </button>
        </div>

        <div class={`${ui.modalBody} space-y-6`}>
          {statusMsg && (
            <div class={statusKind === 'error' ? ui.alertError : ui.alertSuccess}>{statusMsg}</div>
          )}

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

          {/* Valuation Guide cache reload */}
          <section class={`${ui.surfaceSubtle} p-4 flex flex-wrap items-center justify-between gap-3`}>
            <div>
              <h3 class="text-sm font-bold text-slate-900 dark:text-slate-100">
                Valuation Guide Cache
              </h3>
              <p class="text-xs text-slate-500 dark:text-slate-400">
                Reload immediately after editing the Valuation Guide sheet or running a CLI catalog
                audit (skips the 6-hour cache TTL).
              </p>
            </div>
            <button
              type="button"
              disabled={reloadingCache}
              onClick={handleReloadCatalogCache}
              class={`${ui.btnSecondary} !px-3 !py-1.5 !text-xs shrink-0`}
            >
              {reloadingCache ? 'Reloading…' : 'Reload Guide from Sheet'}
            </button>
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
                {suggestions.map((s) => {
                  const isPromoting = promotingId === s.suggestionId && promoteDraft !== null;
                  return (
                    <div key={s.suggestionId} class="px-4 py-3">
                      <div class="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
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
                            disabled={promotingBusy}
                            onClick={() => handleResolve(s, 'dismiss')}
                            class={`${ui.btnSecondary} !px-2.5 !py-1 !text-xs`}
                          >
                            Dismiss
                          </button>
                          <button
                            type="button"
                            disabled={promotingBusy}
                            onClick={() =>
                              isPromoting ? closePromoteEditor() : openPromoteEditor(s)
                            }
                            class={`${ui.btnPrimary} !px-3 !py-1 !text-xs`}
                          >
                            {isPromoting ? 'Close' : 'Promote'}
                          </button>
                        </div>
                      </div>
                      {isPromoting && renderPromoteForm(s, promoteDraft)}
                    </div>
                  );
                })}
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
