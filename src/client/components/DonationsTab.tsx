import { useEffect, useMemo, useState } from 'preact/hooks';
import type { CharityRecord, DonationRecord, DonationType } from '../../shared/types';
import { parseReceiptRef } from '../../shared/receiptRef';
import { formatCurrency, formatDisplayDate, sortCharitiesAlpha } from '../state';
import { ui } from '../ui';
import { CharityMultiSelect } from './CharityMultiSelect';
import { IconChevronDown, IconEdit, IconReceipt, IconTrash } from './Icons';

interface DonationsTabProps {
  charities: CharityRecord[];
  donations: DonationRecord[];
  typeFilter: 'all' | DonationType;
  onTypeFilterChange: (type: 'all' | DonationType) => void;
  onEdit: (donation: DonationRecord) => void;
  onDelete: (donation: DonationRecord) => void;
  onViewReceipt: (donation: DonationRecord) => void;
  onAddFirst: () => void;
  onCopyToast: (msg: string) => void;
}

export function DonationsTab({
  charities,
  donations,
  typeFilter,
  onTypeFilterChange,
  onEdit,
  onDelete,
  onViewReceipt,
  onAddFirst,
  onCopyToast,
}: DonationsTabProps) {
  const [selectedCharityIds, setSelectedCharityIds] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [groupByCharity, setGroupByCharity] = useState(true);
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});

  const sortedCharities = useMemo(() => sortCharitiesAlpha(charities), [charities]);

  const charityMap = useMemo(() => {
    const m = new Map<string, CharityRecord>();
    for (const c of charities) m.set(c.charityId, c);
    return m;
  }, [charities]);

  // Prune stale charity IDs if a charity is reconciled or removed
  useEffect(() => {
    setSelectedCharityIds((prev) => {
      const pruned = prev.filter((id) => charityMap.has(id));
      return pruned.length === prev.length ? prev : pruned;
    });
  }, [charityMap]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return donations.filter((d) => {
      if (typeFilter !== 'all' && d.type !== typeFilter) return false;
      if (selectedCharityIds.length > 0 && !selectedCharityIds.includes(d.charityId)) return false;
      if (q) {
        const charityName = charityMap.get(d.charityId)?.name.toLowerCase() || '';
        const hay = `${d.itemName} ${d.category} ${d.paymentType} ${d.receiptRef} ${d.notes} ${charityName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [donations, typeFilter, selectedCharityIds, search, charityMap]);

  const grouped = useMemo(() => {
    const map = new Map<
      string,
      { charity: CharityRecord | undefined; items: DonationRecord[]; total: number }
    >();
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

  const toggleCharityCollapsed = (cid: string) => {
    setCollapsedIds((prev) => ({ ...prev, [cid]: !prev[cid] }));
  };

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
          class={`ml-2 ${ui.badgeReceipt}`}
          title={`View receipt: ${parsed.label}`}
        >
          <IconReceipt class="w-3 h-3" />
          <span>View Receipt</span>
        </button>
      );
    }
    return (
      <button
        type="button"
        onClick={() => handleCopyReceipt(parsed.raw)}
        class="ml-2 inline-flex items-center text-xs font-normal bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded"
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
        class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition"
      >
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2">
            <span class={d.type === 'goods' ? ui.badgeGoods : ui.badgeCash}>
              {d.type === 'goods' ? 'Goods' : 'Cash'}
            </span>
            <span class="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {formatDisplayDate(d.donationDate)}
            </span>
            {showCharityName && charity && (
              <span class="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
                · {charity.name}
              </span>
            )}
          </div>

          <div class="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
            {d.type === 'goods' ? (
              <span>
                {d.itemName}
                <span class="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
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
          {d.notes && (
            <div class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{d.notes}</div>
          )}
        </div>

        <div class="flex items-center justify-between sm:justify-end gap-3 shrink-0">
          <span class="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatCurrency(d.totalValue)}
          </span>
          <div class="flex items-center gap-1">
            <button type="button" onClick={() => onEdit(d)} class={ui.btnGhost}>
              <IconEdit />
              <span>Edit</span>
            </button>
            <button type="button" onClick={() => onDelete(d)} class={ui.btnGhostDanger}>
              <IconTrash />
              <span>Delete</span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div class="space-y-4">
      {/* Filter bar — Row 1: full-width Search; Row 2 (mobile): All/Goods/Cash + By Charity/Chronological filling full row; Row 3 (mobile): All Charities dropdown filling full row */}
      <div class={`${ui.card} p-3 space-y-2.5`}>
        <input
          type="text"
          value={search}
          onInput={(e) => setSearch((e.target as HTMLInputElement).value)}
          placeholder="Search donations by item, charity, or note…"
          class={`${ui.input} !py-2 !text-sm w-full`}
        />

        <div class="flex flex-col sm:flex-row sm:items-center gap-2">
          <div class="flex items-center gap-2 w-full sm:w-auto">
            <div class="grid grid-cols-3 sm:inline-flex flex-1 min-w-0 sm:flex-none rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
              {(['all', 'goods', 'cash'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => onTypeFilterChange(t)}
                  class={`px-1.5 sm:px-3 py-1 rounded-lg text-xs font-semibold capitalize transition text-center whitespace-nowrap ${
                    typeFilter === t
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setGroupByCharity((v) => !v)}
              class={`${ui.btnSecondary} !py-1.5 !px-3 !text-xs shrink-0 whitespace-nowrap`}
            >
              {groupByCharity ? 'By Charity' : 'Chronological'}
            </button>
          </div>

          <CharityMultiSelect
            charities={sortedCharities}
            selectedIds={selectedCharityIds}
            onChange={setSelectedCharityIds}
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div class={`${ui.card} p-10 text-center`}>
          <p class="text-sm font-medium text-slate-700 dark:text-slate-200">
            No donations recorded for this view.
          </p>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Tap the + button to add a donation, or browse the Valuation Guide.
          </p>
          <button type="button" onClick={onAddFirst} class={`mt-4 ${ui.btnPrimary}`}>
            Add Donation
          </button>
        </div>
      ) : groupByCharity ? (
        <div class="space-y-3.5">
          {grouped.map(([cid, group]) => {
            const isCollapsed = Boolean(collapsedIds[cid]);
            return (
              <div key={cid} class={`${ui.card} overflow-hidden`}>
                <button
                  type="button"
                  onClick={() => toggleCharityCollapsed(cid)}
                  aria-expanded={!isCollapsed}
                  class={`w-full text-left flex items-center justify-between gap-3 px-4 py-3 ${ui.cardHeader} ${
                    isCollapsed ? '!border-b-0' : ''
                  } hover:bg-slate-100/80 dark:hover:bg-slate-800 transition`}
                >
                  <div class="flex items-start gap-2.5 min-w-0">
                    <IconChevronDown
                      class={`w-4 h-4 mt-0.5 text-slate-500 dark:text-slate-400 shrink-0 transition-transform duration-200 ${
                        isCollapsed ? '-rotate-90' : 'rotate-0'
                      }`}
                    />
                    <div class="min-w-0">
                      <div class="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                        {group.charity?.name || 'Unknown Charity'}
                        {group.charity?.ein && (
                          <span class="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
                            EIN {group.charity.ein}
                          </span>
                        )}
                      </div>
                      <div class="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {group.items.length} donation{group.items.length === 1 ? '' : 's'}
                        {group.charity?.address ? ` · ${group.charity.address}` : ''}
                      </div>
                    </div>
                  </div>
                  <div class={`text-sm font-bold ${ui.textAccent} tabular-nums shrink-0`}>
                    {formatCurrency(group.total)}
                  </div>
                </button>
                {!isCollapsed && (
                  <div class={ui.divider}>{group.items.map((d) => renderRow(d, false))}</div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div class={`${ui.card} ${ui.divider}`}>{filtered.map((d) => renderRow(d, true))}</div>
      )}
    </div>
  );
}
