import type { YearSummary } from '../../shared/types';
import { formatCurrency } from '../state';

interface KpiStripProps {
  taxYear: number;
  summary: YearSummary;
}

export function KpiStrip({ taxYear, summary }: KpiStripProps) {
  return (
    <section class="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
      <div class="rounded-2xl bg-white border border-emerald-200/80 p-5 shadow-sm">
        <div class="text-xs font-semibold uppercase tracking-wider text-emerald-700 mb-1">
          {taxYear} Total Deductible
        </div>
        <div class="text-3xl font-bold text-slate-900 tabular-nums">
          {formatCurrency(summary.totalDeductible)}
        </div>
        <div class="text-xs text-slate-500 mt-1">
          {summary.goodsEntryCount + summary.cashEntryCount} recorded contributions
        </div>
      </div>

      <div class="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
        <div class="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">
          Goods Donated (Non-Cash)
        </div>
        <div class="text-2xl font-bold text-slate-900 tabular-nums">
          {formatCurrency(summary.goodsTotal)}
        </div>
        <div class="text-xs text-slate-500 mt-1">
          {summary.goodsItemCount} items across {summary.goodsEntryCount} entries
        </div>
      </div>

      <div class="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
        <div class="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">
          Cash Donated
        </div>
        <div class="text-2xl font-bold text-slate-900 tabular-nums">
          {formatCurrency(summary.cashTotal)}
        </div>
        <div class="text-xs text-slate-500 mt-1">{summary.cashEntryCount} cash gifts</div>
      </div>
    </section>
  );
}
