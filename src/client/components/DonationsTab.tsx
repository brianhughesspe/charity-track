import { useMemo, useState } from 'preact/hooks';
import type { CharityRecord, DonationRecord, DonationType } from '../../shared/types';
import { parseReceiptRef } from '../../shared/receiptRef';
import { formatCurrency } from '../state';

interface DonationsTabProps {
  charities: CharityRecord[];
  donations: DonationRecord[];
  onEdit: (donation: DonationRecord) => void;
  onDelete: (donation: DonationRecord) => void;
  onViewReceipt: (donation: DonationRecord) => void;
  onAddFirst: () => void;
  onCopyToast: (msg: string) => void;
}

export function DonationsTab({
  charities,
  donations,
  onEdit,
  onDelete,
  onViewReceipt,
  onAddFirst,
  onCopyToast,
}: DonationsTabProps) {
  const [typeFilter, setTypeFilter] = useState<'all' | DonationType>('all');
  const [charityFilter, setCharityFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [groupByCharity, setGroupByCharity] = useState(true);

  const charityMap = useMemo(() => {
    const m = new Map<string, CharityRecord>();
    for (const c of charities) m.set(c.charityId, c);
    return m;
  }, [charities]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return donations.filter((d) => {
      if (typeFilter !== 'all' && d.type !== typeFilter) return false;
      if (charityFilter !== 'all' && d.charityId !== charityFilter) return false;
      if (q) {
        const charityName = charityMap.get(d.charityId)?.name.toLowerCase() || '';
        const hay = `${d.itemName} ${d.category} ${d.paymentType} ${d.receiptRef} ${d.notes} ${charityName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [donations, typeFilter, charityFilter, search, charityMap]);

  const grouped = useMemo(() => {
    const map = new Map<string, { charity: CharityRecord | undefined; items: DonationRecord[]; total: number }>();
    for (const d of filtered) {
      const existing = map.get(d.charityId) || {
        charity: charityMap.get(d.charityId),
        items: [],
        total: 0,
      };
      existing.items.push(d);
      existing.total += d.totalValue;
      map.set(d.charityId, existing);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].total - a[1].total);
  }, [filtered, charityMap]);

  const handleCopyReceipt = (ref: string) => {
    try {
      navigator.clipboard?.writeText(ref);
      onCopyToast(`Copied receipt reference: ${ref}`);
    } catch {
      onCopyToast(ref);
    }
  };

  const renderReceiptBadge = (d: DonationRecord) => {
    const parsed = parseReceiptRef(d.receiptRef);
    if (parsed.kind === 'none') return null;
    if (parsed.kind === 'drive' || parsed.kind === 'url') {
      return (
        <button
          type="button"
          onClick={() => onViewReceipt(d)}
          class="ml-2 inline-flex items-center gap-1 text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/80 px-2 py-0.5 rounded-md transition"
          title={`View receipt: ${parsed.label}`}
        >
          View Receipt
        </button>
      );
    }
    return (
      <button
        type="button"
        onClick={() => handleCopyReceipt(parsed.raw)}
        class="ml-2 inline-flex items-center text-xs font-normal bg-slate-100 hover:bg-slate-200 text-slate-600 px-2 py-0.5 rounded"
        title="Click to copy receipt reference"
      >
        {parsed.label}
      </button>
    );
  };

  const renderRow = (d: DonationRecord, showCharityName: boolean) => {
    const charity = charityMap.get(d.charityId);
    return (
      <div
        key={d.donationId}
        class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 hover:bg-slate-50/80 transition"
      >
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2">
            <span
              class={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                d.type === 'goods'
                  ? 'bg-sky-50 text-sky-700 border border-sky-200/70'
                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
              }`}
            >
              {d.type === 'goods' ? 'Goods' : 'Cash'}
            </span>
            <span class="text-xs text-slate-500 tabular-nums">{d.donationDate}</span>
            {showCharityName && charity && (
              <span class="text-xs font-medium text-slate-600 truncate">· {charity.name}</span>
            )}
          </div>

          <div class="mt-1 text-sm font-medium text-slate-900">
            {d.type === 'goods' ? (
              <span>
                {d.itemName}
                <span class="ml-2 text-xs font-normal text-slate-500">
                  {d.quality} · Qty {d.quantity ?? 1} × {formatCurrency(d.unitFmv ?? 0)}
                </span>
                {renderReceiptBadge(d)}
              </span>
            ) : (
              <span>
                {d.paymentType || 'Cash'} Donation
                {renderReceiptBadge(d)}
              </span>
            )}
          </div>
          {d.notes && <div class="text-xs text-slate-500 mt-0.5">{d.notes}</div>}
        </div>

        <div class="flex items-center justify-between sm:justify-end gap-3 shrink-0">
          <span class="text-sm font-bold text-slate-900 tabular-nums">
            {formatCurrency(d.totalValue)}
          </span>
          <div class="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onEdit(d)}
              class="text-xs font-medium text-slate-600 hover:text-slate-900 px-2 py-1 rounded-lg hover:bg-slate-100"
            >
              Edit
            </button>
            <button
              type="button"
              onClick={() => onDelete(d)}
              class="text-xs font-medium text-rose-600 hover:text-rose-800 px-2 py-1 rounded-lg hover:bg-rose-50"
            >
              Delete
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div class="space-y-4">
      {/* Filter bar */}
      <div class="flex flex-wrap items-center gap-2.5 bg-white p-3 rounded-2xl border border-slate-200 shadow-sm">
        <div class="inline-flex rounded-xl bg-slate-100 p-1">
          {(['all', 'goods', 'cash'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(t)}
              class={`px-3 py-1 rounded-lg text-xs font-semibold capitalize transition ${
                typeFilter === t ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <select
          aria-label="Filter by charity"
          value={charityFilter}
          onChange={(e) => setCharityFilter((e.target as HTMLSelectElement).value)}
          class="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
        >
          <option value="all">All Charities</option>
          {charities.map((c) => (
            <option key={c.charityId} value={c.charityId}>
              {c.name}
            </option>
          ))}
        </select>

        <input
          type="text"
          value={search}
          onInput={(e) => setSearch((e.target as HTMLInputElement).value)}
          placeholder="Filter donations…"
          class="flex-1 min-w-[160px] rounded-xl border border-slate-200 px-3 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
        />

        <button
          type="button"
          onClick={() => setGroupByCharity((v) => !v)}
          class="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          {groupByCharity ? 'View: By Charity' : 'View: Chronological'}
        </button>
      </div>

      {filtered.length === 0 ? (
        <div class="rounded-2xl bg-white border border-slate-200 p-10 text-center">
          <p class="text-sm font-medium text-slate-700">No donations recorded for this view.</p>
          <p class="text-xs text-slate-500 mt-1">
            Add a cash gift or browse the Valuation Guide to log donated goods.
          </p>
          <button
            type="button"
            onClick={onAddFirst}
            class="mt-4 inline-flex items-center rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-sm font-semibold text-white"
          >
            + Add Donation
          </button>
        </div>
      ) : groupByCharity ? (
        <div class="space-y-4">
          {grouped.map(([cid, group]) => (
            <div key={cid} class="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
              <div class="flex flex-wrap items-center justify-between gap-2 bg-slate-50/80 border-b border-slate-200 px-4 py-3">
                <div class="min-w-0">
                  <div class="text-sm font-bold text-slate-900 truncate">
                    {group.charity?.name || 'Unknown Charity'}
                    {group.charity?.ein && (
                      <span class="ml-2 text-xs font-normal text-slate-500">
                        EIN {group.charity.ein}
                      </span>
                    )}
                  </div>
                  {group.charity?.address && (
                    <div class="text-xs text-slate-500 truncate">{group.charity.address}</div>
                  )}
                </div>
                <div class="text-sm font-bold text-emerald-700 tabular-nums">
                  {formatCurrency(group.total)}
                </div>
              </div>
              <div class="divide-y divide-slate-100">
                {group.items.map((d) => renderRow(d, false))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div class="rounded-2xl bg-white border border-slate-200 shadow-sm divide-y divide-slate-100">
          {filtered.map((d) => renderRow(d, true))}
        </div>
      )}
    </div>
  );
}
