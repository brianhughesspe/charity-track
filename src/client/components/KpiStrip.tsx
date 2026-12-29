import type { YearSummary } from '../../shared/types';
import { formatCurrency } from '../state';
import { ui } from '../ui';

interface KpiStripProps {
  taxYear: number;
  summary: YearSummary;
}

export function KpiStrip({ taxYear, summary }: KpiStripProps) {
  return (
    <section class="mb-5 sm:mb-6">
      {/* Option A Mobile Hero Card (< sm) — single compact summary, no stacked KPI cards */}
      <div class="sm:hidden rounded-2xl bg-gradient-to-br from-emerald-600 to-emerald-700 text-white p-4 shadow-sm">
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
        <div class="grid grid-cols-2 gap-2">
          <div class="rounded-xl bg-white/15 px-3 py-2">
            <div class="text-[11px] text-emerald-100">Goods ({summary.goodsItemCount} items)</div>
            <div class="text-sm font-bold tabular-nums">{formatCurrency(summary.goodsTotal)}</div>
          </div>
          <div class="rounded-xl bg-white/15 px-3 py-2">
            <div class="text-[11px] text-emerald-100">Cash ({summary.cashEntryCount} gifts)</div>
            <div class="text-sm font-bold tabular-nums">{formatCurrency(summary.cashTotal)}</div>
          </div>
        </div>
      </div>

      {/* Desktop 3-card KPI strip (sm+) */}
      <div class="hidden sm:grid sm:grid-cols-3 gap-4">
        <div class={`${ui.card} !border-emerald-200 dark:!border-emerald-800/80 p-5`}>
          <div class="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-1">
            {taxYear} Total Deductible
          </div>
          <div class="text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatCurrency(summary.totalDeductible)}
          </div>
          <div class="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {summary.goodsEntryCount + summary.cashEntryCount} recorded contributions
          </div>
        </div>

        <div class={`${ui.card} p-5`}>
          <div class="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
            Goods Donated (Non-Cash)
          </div>
          <div class="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatCurrency(summary.goodsTotal)}
          </div>
          <div class="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {summary.goodsItemCount} items across {summary.goodsEntryCount} entries
          </div>
        </div>

        <div class={`${ui.card} p-5`}>
          <div class="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
            Cash Donated
          </div>
          <div class="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatCurrency(summary.cashTotal)}
          </div>
          <div class="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {summary.cashEntryCount} cash gifts
          </div>
        </div>
      </div>
    </section>
  );
}
