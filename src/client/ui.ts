/**
 * Centralized CharityTrack UI design tokens.
 * Keep all cards, buttons, inputs, modals, and badges wired through these tokens
 * so Light, Dark, and System themes stay 100% consistent across every screen.
 */
export const ui = {
  // Surfaces
  page: 'min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors',
  card: 'rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm',
  cardHeader:
    'bg-slate-50/90 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800',
  surfaceSubtle:
    'rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80',
  divider: 'divide-y divide-slate-100 dark:divide-slate-800',

  // Typography
  textPrimary: 'text-slate-900 dark:text-slate-100',
  textSecondary: 'text-slate-600 dark:text-slate-300',
  textMuted: 'text-slate-500 dark:text-slate-400',
  textAccent: 'text-emerald-700 dark:text-emerald-400',
  label: 'block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1',

  // Inputs
  input:
    'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500',
  select:
    'rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 pl-3 pr-9 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500',

  // Buttons
  btnPrimary:
    'inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-4 py-2 text-sm font-semibold text-white shadow-sm transition',
  btnSecondary:
    'inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 disabled:opacity-60 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 transition',
  btnDanger:
    'inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 px-4 py-2 text-sm font-semibold text-white shadow-sm transition',
  btnGhost:
    'inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition',
  btnGhostDanger:
    'inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 transition',

  // Modals (solid translucent backdrop — prevents GPU scroll flicker)
  // Full-screen on mobile (< sm) with pinned header/footer + scrollable body; centered card on sm+
  modalBackdrop:
    'fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-0 sm:p-4',
  modalBackdropNested:
    'fixed inset-0 z-[60] bg-slate-950/60 flex items-center justify-center p-0 sm:p-4',
  modalBackdropDialog:
    'fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4',
  modalPanel:
    'w-full h-[100dvh] sm:h-auto sm:max-h-[90dvh] bg-white dark:bg-slate-900 rounded-none sm:rounded-2xl shadow-xl border-0 sm:border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden',
  modalPanelDialog:
    'w-full bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 max-h-[90dvh] flex flex-col overflow-hidden',
  modalHeader:
    'shrink-0 flex items-center justify-between gap-3 px-4 sm:px-5 pt-[max(0.875rem,env(safe-area-inset-top))] pb-3.5 bg-white dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800',
  modalBody: 'flex-1 overflow-y-auto overscroll-contain min-h-0 p-4 sm:p-6',
  modalFooter:
    'shrink-0 px-4 sm:px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] bg-white dark:bg-slate-900 border-t border-slate-100 dark:border-slate-800',

  // Badges & alerts
  badgeGoods:
    'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800',
  badgeCash:
    'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800',
  badgeReceipt:
    'inline-flex items-center gap-1 text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800 px-2 py-0.5 rounded-md transition',
  alertError:
    'rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300',
  alertSuccess:
    'rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300',
} as const;
