import { useEffect, useRef, useState } from 'preact/hooks';
import type { AuthMeResponse } from '../../shared/types';
import type { ThemeMode } from '../theme';
import { ui } from '../ui';
import { BrandLogo } from './BrandLogo';
import { IconExport } from './Icons';

interface TopBarProps {
  me: AuthMeResponse;
  taxYear: number;
  availableYears: number[];
  exportingPdf: boolean;
  syncing?: boolean;
  theme: ThemeMode;
  onThemeChange: (mode: ThemeMode) => void;
  onYearChange: (year: number) => void;
  onExportPdf: () => void;
  onOpenAdmin: () => void;
  onSignOut: () => void;
}

export function TopBar({
  me,
  taxYear,
  availableYears,
  exportingPdf,
  syncing = false,
  theme,
  onThemeChange,
  onYearChange,
  onExportPdf,
  onOpenAdmin,
  onSignOut,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const wasSyncingRef = useRef(syncing);

  useEffect(() => {
    let timer: number | undefined;
    if (wasSyncingRef.current && !syncing) {
      setFinishing(true);
      timer = window.setTimeout(() => setFinishing(false), 350);
    } else if (syncing) {
      setFinishing(false);
    }
    wasSyncingRef.current = syncing;
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [syncing]);

  const initial = (me.user.displayName || me.user.email || 'U').slice(0, 1).toUpperCase();
  const isAdmin = me.user.role === 'admin';
  const pendingCount = me.pendingSuggestionsCount ?? 0;

  return (
    <header class="sticky top-0 z-30 pt-[env(safe-area-inset-top)] bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
      {(syncing || finishing) && (
        <div
          aria-hidden="true"
          class={`absolute top-[env(safe-area-inset-top)] inset-x-0 h-0.5 bg-emerald-100 dark:bg-emerald-950 overflow-hidden pointer-events-none transition-opacity duration-300 ${
            finishing ? 'opacity-0' : 'opacity-100'
          }`}
        >
          <div
            class={
              finishing
                ? 'h-full w-full bg-emerald-600 dark:bg-emerald-400'
                : 'h-full bg-emerald-600 dark:bg-emerald-400 ct-sync-bar'
            }
          />
        </div>
      )}
      <div class="max-w-6xl mx-auto px-3.5 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5 min-w-0">
          <BrandLogo size="sm" />
          <span class="font-bold text-base sm:text-lg tracking-tight text-slate-900 dark:text-slate-100 truncate">
            CharityTrack
          </span>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <select
            aria-label="Tax Year"
            value={taxYear}
            onChange={(e) => onYearChange(Number((e.target as HTMLSelectElement).value))}
            class="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-2.5 pr-8 py-1.5 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            {availableYears.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={exportingPdf}
            onClick={onExportPdf}
            class={`${ui.btnSecondary} !px-2.5 sm:!px-3 !py-1.5 !text-xs sm:!text-sm !rounded-lg whitespace-nowrap`}
          >
            <IconExport class="w-4 h-4 shrink-0" />
            <span>{exportingPdf ? 'Exporting…' : 'Export'}</span>
          </button>

          <div class="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Account menu"
              class="relative w-9 h-9 rounded-full bg-slate-900 dark:bg-slate-700 text-white font-semibold text-sm flex items-center justify-center hover:bg-slate-800 dark:hover:bg-slate-600 transition shrink-0"
            >
              {initial}
              {isAdmin && pendingCount > 0 && (
                <span class="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-amber-500 text-[10px] font-bold text-white flex items-center justify-center">
                  {pendingCount}
                </span>
              )}
            </button>

            {menuOpen && (
              <>
                <div class="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
                <div class="absolute right-0 mt-2 w-64 rounded-xl bg-white dark:bg-slate-900 shadow-lg border border-slate-200 dark:border-slate-800 py-2 z-20">
                  <div class="px-4 py-2 border-b border-slate-100 dark:border-slate-800">
                    <div class="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {me.user.displayName}
                    </div>
                    <div class="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {me.user.email}
                    </div>
                  </div>

                  {/* Theme segmented control */}
                  <div class="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800">
                    <div class="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                      Appearance
                    </div>
                    <div class="grid grid-cols-3 rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-xs font-semibold">
                      {(['light', 'dark', 'system'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => onThemeChange(m)}
                          class={`py-1 rounded-md capitalize transition ${
                            theme === m
                              ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>

                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenAdmin();
                      }}
                      class="w-full text-left px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                    >
                      <span>Admin Panel</span>
                      {pendingCount > 0 && (
                        <span class="rounded-full bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 px-2 py-0.5 text-xs font-semibold">
                          {pendingCount} new
                        </span>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onSignOut();
                    }}
                    class="w-full text-left px-4 py-2 text-sm text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60"
                  >
                    Sign Out
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
