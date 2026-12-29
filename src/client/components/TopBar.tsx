import { useState } from 'preact/hooks';
import type { AuthMeResponse } from '../../shared/types';
import { BrandLogo } from './BrandLogo';

interface TopBarProps {
  me: AuthMeResponse;
  taxYear: number;
  availableYears: number[];
  exportingPdf: boolean;
  syncing?: boolean;
  onYearChange: (year: number) => void;
  onAddDonation: () => void;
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
  onYearChange,
  onAddDonation,
  onExportPdf,
  onOpenAdmin,
  onSignOut,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const initial = (me.user.displayName || me.user.email || 'U').slice(0, 1).toUpperCase();
  const isAdmin = me.user.role === 'admin';
  const pendingCount = me.pendingSuggestionsCount ?? 0;

  return (
    <header class="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
      {syncing && (
        <div class="h-0.5 w-full bg-emerald-100 overflow-hidden">
          <div class="h-full w-1/3 bg-emerald-600 animate-pulse" />
        </div>
      )}
      <div class="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <BrandLogo size="sm" />
          <span class="font-bold text-lg tracking-tight text-slate-900 truncate">CharityTrack</span>
          <select
            aria-label="Tax Year"
            value={taxYear}
            onChange={(e) => onYearChange(Number((e.target as HTMLSelectElement).value))}
            class="ml-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            {availableYears.map((y) => (
              <option key={y} value={y}>
                Tax Year {y}
              </option>
            ))}
          </select>
        </div>

        <div class="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            disabled={exportingPdf}
            onClick={onExportPdf}
            class="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 px-3 py-2 text-sm font-medium text-slate-700 transition"
          >
            <span>{exportingPdf ? 'Generating…' : 'Export PDF'}</span>
          </button>

          <button
            type="button"
            onClick={onAddDonation}
            class="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition"
          >
            <span>+ Add Donation</span>
          </button>

          <div class="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Account menu"
              class="relative w-9 h-9 rounded-full bg-slate-900 text-white font-semibold text-sm flex items-center justify-center hover:bg-slate-800 transition"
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
                <div class="absolute right-0 mt-2 w-60 rounded-xl bg-white shadow-lg border border-slate-200 py-2 z-20">
                  <div class="px-4 py-2 border-b border-slate-100">
                    <div class="text-sm font-semibold text-slate-900 truncate">
                      {me.user.displayName}
                    </div>
                    <div class="text-xs text-slate-500 truncate">{me.user.email}</div>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenAdmin();
                      }}
                      class="w-full text-left px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 flex items-center justify-between"
                    >
                      <span>Admin Panel</span>
                      {pendingCount > 0 && (
                        <span class="rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-xs font-semibold">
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
                    class="w-full text-left px-4 py-2 text-sm text-rose-600 hover:bg-rose-50"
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
