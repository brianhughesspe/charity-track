import type { DonationType, YearSummary } from '../../shared/types';
import { formatCurrency } from '../state';
import { ui } from '../ui';

interface KpiStripProps {
  taxYear: number;
  summary: YearSummary;
  typeFilter: 'all' | DonationType;
  isOnDonationsTab: boolean;
  onSelectTypeFilter: (type: 'all' | DonationType) => void;
}

export function KpiStrip({
  taxYear,
  summary,
  typeFilter,
  isOnDonationsTab,
  onSelectTypeFilter,
}: KpiStripProps) {
  const handlePick = (target: 'all' | DonationType) => {
    if (target === 'all') {
      onSelectTypeFilter('all');
    } else if (isOnDonationsTab && typeFilter === target) {
      onSelectTypeFilter('all');
    } else {
      onSelectTypeFilter(target);
    }
  };

  return (
    <section class={isOnDonationsTab ? 'mb-5 sm:mb-6' : 'hidden sm:block sm:mb-6'}>
      {/* Option A Mobile Hero Card (< sm) — single compact summary with clickable Goods / Cash filters */}
      <div class="sm:hidden rounded-2xl bg-gradient-to-br from-emerald-600 to-emerald-700 text-white p-4 shadow-sm">
        <button
          type="button"
          onClick={() => handlePick('all')}
          aria-pressed={typeFilter === 'all'}
          class="w-full text-left block"
        >
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-bold uppercase tracking-wider text-emerald-100">
              {taxYear} Total Deductible
            </span>
            <span class="text-[11px] text-emerald-100">
              {summary.goodsEntryCount + summary.cashEntryCount} entries
            </span>
          </div>
          <div class="text-3xl font-extrabold tracking-tight tabular-nums mt-0.5 mb-3">
            {formatCurrency(summary.totalDeductible)}
          </div>
        </button>

        <div class="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handlePick('goods')}
            aria-pressed={typeFilter === 'goods'}
            class={`text-left rounded-xl px-3 py-2 transition ${
              typeFilter === 'goods'
                ? 'bg-white/25 ring-2 ring-white'
                : 'bg-white/15 hover:bg-white/20'
            }`}
          >
            <div class="text-[11px] text-emerald-100">Goods ({summary.goodsItemCount} items)</div>
            <div class="text-sm font-bold tabular-nums">{formatCurrency(summary.goodsTotal)}</div>
          </button>

          <button
            type="button"
            onClick={() => handlePick('cash')}
            aria-pressed={typeFilter === 'cash'}
            class={`text-left rounded-xl px-3 py-2 transition ${
              typeFilter === 'cash'
                ? 'bg-white/25 ring-2 ring-white'
                : 'bg-white/15 hover:bg-white/20'
            }`}
          >
            <div class="text-[11px] text-emerald-100">Cash ({summary.cashEntryCount} gifts)</div>
            <div class="text-sm font-bold tabular-nums">{formatCurrency(summary.cashTotal)}</div>
          </button>
        </div>
      </div>

      {/* Desktop 3-card KPI strip (sm+) */}
      <div class="hidden sm:grid sm:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => handlePick('all')}
          aria-pressed={typeFilter === 'all'}
          class={`${ui.card} text-left p-5 transition hover:border-emerald-300 dark:hover:border-emerald-700 ${
            typeFilter === 'all'
              ? '!border-emerald-500 dark:!border-emerald-500 ring-1 ring-emerald-500/40'
              : '!border-emerald-200 dark:!border-emerald-800/80'
          }`}
        >
          <div class="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-1">
            {taxYear} Total Deductible
          </div>
          <div class="text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatCurrency(summary.totalDeductible)}
          </div>
          <div class="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {summary.goodsEntryCount + summary.cashEntryCount} recorded contributions
          </div>
        </button>

        <button
          type="button"
          onClick={() => handlePick('goods')}
          aria-pressed={typeFilter === 'goods'}
          class={`${ui.card} text-left p-5 transition hover:border-emerald-300 dark:hover:border-emerald-700 ${
            typeFilter === 'goods'
              ? '!border-emerald-500 dark:!border-emerald-500 ring-1 ring-emerald-500/40'
              : ''
          }`}
        >
          <div class="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
            Goods Donated (Non-Cash)
          </div>
          <div class="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatCurrency(summary.goodsTotal)}
          </div>
          <div class="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {summary.goodsItemCount} items across {summary.goodsEntryCount} entries
          </div>
        </button>

        <button
          type="button"
          onClick={() => handlePick('cash')}
          aria-pressed={typeFilter === 'cash'}
          class={`${ui.card} text-left p-5 transition hover:border-emerald-300 dark:hover:border-emerald-700 ${
            typeFilter === 'cash'
              ? '!border-emerald-500 dark:!border-emerald-500 ring-1 ring-emerald-500/40'
              : ''
          }`}
        >
          <div class="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
            Cash Donated
          </div>
          <div class="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatCurrency(summary.cashTotal)}
          </div>
          <div class="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {summary.cashEntryCount} cash gifts
          </div>
        </button>
      </div>
    </section>
  );
}
