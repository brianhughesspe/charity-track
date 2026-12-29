import { useEffect, useMemo, useState } from 'preact/hooks';
import type { CatalogItem, CharityRecord, DonationRecord, DonationType } from '../../shared/types';
import { parseReceiptRefs } from '../../shared/receiptRef';
import {
  buildDonationCatalogLookup,
  formatBasketPreview,
  groupDonationsForView,
  resolveDonationCategoryPath,
  type DonationTimelineEntry,
  type GoodsBasketEntry,
} from '../donationGroups';
import { formatCurrency, formatDisplayDate, sortCharitiesAlpha } from '../state';
import { ui } from '../ui';
import { CharityMultiSelect } from './CharityMultiSelect';
import { IconChevronDown, IconEdit, IconPlus, IconReceipt, IconTrash } from './Icons';

interface DonationsTabProps {
  charities: CharityRecord[];
  donations: DonationRecord[];
  catalog: CatalogItem[];
  typeFilter: 'all' | DonationType;
  onTypeFilterChange: (type: 'all' | DonationType) => void;
  onLogDonation: () => void;
  onDonateCharity: (charity: CharityRecord) => void;
  onEditBasket: (basket: GoodsBasketEntry) => void;
  onDeleteBasket: (basket: GoodsBasketEntry) => void;
  onEdit: (donation: DonationRecord) => void;
  onDelete: (donation: DonationRecord) => void;
  onViewReceipt: (donation: DonationRecord, receiptIndex: number) => void;
  onAddFirstGoods: () => void;
  onAddFirstCash: () => void;
  onAddFirstBulk: () => void;
  onCopyToast: (msg: string) => void;
}

export function DonationsTab({
  charities,
  donations,
  catalog,
  typeFilter,
  onTypeFilterChange,
  onLogDonation,
  onDonateCharity,
  onEditBasket,
  onDeleteBasket,
  onEdit,
  onDelete,
  onViewReceipt,
  onAddFirstGoods,
  onAddFirstCash,
  onAddFirstBulk,
  onCopyToast,
}: DonationsTabProps) {
  const [selectedCharityIds, setSelectedCharityIds] = useState<string[]>([]);
  const [groupByCharity, setGroupByCharity] = useState(true);
  const [collapsedCharities, setCollapsedCharities] = useState<Record<string, boolean>>({});
  const [expandedBaskets, setExpandedBaskets] = useState<Record<string, boolean>>({});

  const sortedCharities = useMemo(() => sortCharitiesAlpha(charities), [charities]);

  const charityMap = useMemo(() => {
    const m = new Map<string, CharityRecord>();
    for (const c of charities) m.set(c.charityId, c);
    return m;
  }, [charities]);

  const catalogLookup = useMemo(() => buildDonationCatalogLookup(catalog), [catalog]);

  useEffect(() => {
    setSelectedCharityIds((prev) => {
      const pruned = prev.filter((id) => charityMap.has(id));
      return pruned.length === prev.length ? prev : pruned;
    });
  }, [charityMap]);

  const filtered = useMemo(() => {
    return donations.filter((d) => {
      if (typeFilter !== 'all' && d.type !== typeFilter) return false;
      if (selectedCharityIds.length > 0 && !selectedCharityIds.includes(d.charityId)) return false;
      return true;
    });
  }, [donations, typeFilter, selectedCharityIds]);

  const groupedByCharity = useMemo(() => {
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
    return Array.from(map.entries())
      .map(([cid, g]) => ({
        cid,
        charity: g.charity,
        entries: groupDonationsForView(g.items),
        total: g.total,
      }))
      .sort((a, b) => b.total - a.total);
  }, [filtered, charityMap]);

  const chronologicalEntries = useMemo(() => groupDonationsForView(filtered), [filtered]);

  const toggleCharityCollapsed = (cid: string) => {
    setCollapsedCharities((prev) => ({ ...prev, [cid]: !prev[cid] }));
  };

  const toggleBasketExpanded = (key: string) => {
    setExpandedBaskets((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleCopyReceipt = (ref: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(ref)
        .then(() => onCopyToast(`Copied receipt reference: ${ref}`))
        .catch(() => onCopyToast(`Receipt reference: ${ref}`));
    } else {
      onCopyToast(`Receipt reference: ${ref}`);
    }
  };

  const renderReceiptPills = (targetDonation: DonationRecord, receiptRef: string) => {
    const refs = parseReceiptRefs(receiptRef);
    return refs.map((parsed, idx) => {
      const pillLabel =
        refs.length > 1 ? `Receipt ${idx + 1}` : parsed.kind === 'url' ? 'View Receipt' : parsed.label;
      if (parsed.kind === 'drive' || parsed.kind === 'url') {
        return (
          <button
            key={`${parsed.raw}-${idx}`}
            type="button"
            onClick={() => onViewReceipt(targetDonation, idx)}
            class={ui.badgeReceipt}
            title={`View receipt: ${parsed.label}`}
          >
            <IconReceipt class="w-3 h-3 shrink-0" />
            <span class="truncate max-w-[140px]">{pillLabel}</span>
          </button>
        );
      }
      return (
        <button
          key={`${parsed.raw}-${idx}`}
          type="button"
          onClick={() => handleCopyReceipt(parsed.raw)}
          class="inline-flex items-center text-xs font-normal bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded max-w-[160px] truncate"
          title="Click to copy receipt reference"
        >
          {parsed.label}
        </button>
      );
    });
  };

  const renderTimelineEntry = (entry: DonationTimelineEntry, showCharityName: boolean) => {
    const charity = charityMap.get(entry.charityId);

    if (entry.kind === 'cash') {
      const d = entry.item;
      const hasReceipts = parseReceiptRefs(d.receiptRef).length > 0;
      return (
        <div
          key={entry.key}
          class="px-4 py-3 space-y-2 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class={ui.badgeCash}>Cash</span>
                <span class="text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                  {formatDisplayDate(d.donationDate)}
                </span>
                {showCharityName && charity && (
                  <span class="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                    · {charity.name}
                  </span>
                )}
              </div>
              <div class="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
                {d.paymentType || 'Cash'} Donation
                {d.notes && (
                  <span class="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
                    · {d.notes}
                  </span>
                )}
              </div>
            </div>
            <span class="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
              {formatCurrency(d.totalValue)}
            </span>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              {renderReceiptPills(d, d.receiptRef)}
              <button
                type="button"
                onClick={() => onEdit(d)}
                class="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 bg-slate-100/80 dark:bg-slate-800/80 border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-400 px-2 py-0.5 rounded-md transition"
              >
                <IconPlus class="w-3 h-3" />
                <span>{hasReceipts ? 'Receipt' : 'Add Receipt'}</span>
              </button>
            </div>
            <div class="flex items-center gap-1 shrink-0">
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
    }

    // Layer 2: Expandable Goods Basket Drop-Off
    const isExpanded = Boolean(expandedBaskets[entry.key]);
    const hasReceipts = parseReceiptRefs(entry.receiptRef).length > 0;
    const firstItem = entry.items[0];

    return (
      <div key={entry.key}>
        <div class="px-4 py-3 space-y-2 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition">
          <div class="flex items-start justify-between gap-3">
            <button
              type="button"
              onClick={() => toggleBasketExpanded(entry.key)}
              aria-expanded={isExpanded}
              class="flex-1 min-w-0 text-left flex items-start gap-2"
            >
              <IconChevronDown
                class={`w-4 h-4 mt-0.5 text-slate-500 dark:text-slate-400 shrink-0 transition-transform duration-200 ${
                  isExpanded ? 'rotate-0' : '-rotate-90'
                }`}
              />
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <span class={ui.badgeGoods}>Goods</span>
                  <span class="text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                    {formatDisplayDate(entry.donationDate)}
                  </span>
                  {showCharityName && charity && (
                    <span class="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                      · {charity.name}
                    </span>
                  )}
                </div>
                <div class="mt-0.5 text-xs text-slate-600 dark:text-slate-300 truncate">
                  {formatBasketPreview(
                    entry.items,
                    (item) => resolveDonationCategoryPath(item, catalogLookup),
                    catalogLookup.ambiguousItemNames
                  )}
                </div>
              </div>
            </button>

            <span class={`text-sm font-bold ${ui.textAccent} tabular-nums shrink-0`}>
              {formatCurrency(entry.total)}
            </span>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pl-6">
            <div class="flex flex-wrap items-center gap-1.5">
              {firstItem && renderReceiptPills(firstItem, entry.receiptRef)}
              <button
                type="button"
                onClick={() => onEditBasket(entry)}
                class="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 bg-slate-100/80 dark:bg-slate-800/80 border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-400 px-2 py-0.5 rounded-md transition"
              >
                <IconPlus class="w-3 h-3" />
                <span>{hasReceipts ? 'Receipt' : 'Add Receipt'}</span>
              </button>
            </div>

            <div class="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => onEditBasket(entry)}
                class={ui.btnGhost}
              >
                <IconEdit />
                <span>Edit Basket</span>
              </button>
              <button
                type="button"
                onClick={() => onDeleteBasket(entry)}
                class={ui.btnGhostDanger}
              >
                <IconTrash />
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>

        {/* Layer 3: Expanded Item Breakdown */}
        {isExpanded && (
          <div class={`bg-slate-50/80 dark:bg-slate-800/35 border-t border-slate-100 dark:border-slate-800 pl-8 pr-4 ${ui.divider}`}>
            {entry.items.map((item) => {
              const itemPath = resolveDonationCategoryPath(item, catalogLookup);
              return (
                <div
                  key={item.donationId}
                  class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2.5"
                >
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                      <span>{item.itemName}</span>
                      {item.quality === 'Custom' && (
                        <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800">
                          Custom price
                        </span>
                      )}
                    </div>
                    {itemPath && (
                      <div class={`text-[11px] ${ui.textMuted} truncate`}>{itemPath}</div>
                    )}
                    <div class="text-xs text-slate-500 dark:text-slate-400">
                      {item.quality || 'High'} · Qty {item.quantity ?? 1} ×{' '}
                      {formatCurrency(item.unitFmv ?? 0)}
                      {item.notes ? ` · ${item.notes}` : ''}
                    </div>
                  </div>

                  <div class="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                    <span class="text-xs font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                      {formatCurrency(item.totalValue)}
                    </span>
                    <div class="flex items-center gap-1">
                      <button type="button" onClick={() => onEdit(item)} class={ui.btnGhost}>
                        <IconEdit />
                        <span>Edit</span>
                      </button>
                      <button type="button" onClick={() => onDelete(item)} class={ui.btnGhostDanger}>
                        <IconTrash />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const hasActiveFilters = typeFilter !== 'all' || selectedCharityIds.length > 0;

  return (
    <div class="space-y-4">
      <button
        type="button"
        onClick={onLogDonation}
        class={`${ui.btnPrimary} w-full !py-3 !text-sm shadow-sm`}
      >
        <IconPlus class="w-4 h-4" />
        <span>Log Donation</span>
      </button>

      {donations.length > 0 && (
        <div class={`${ui.card} p-3`}>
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
      )}

      {filtered.length === 0 ? (
        <div class={`${ui.card} p-10 text-center`}>
          <p class="text-sm font-medium text-slate-700 dark:text-slate-200">
            {donations.length > 0 && hasActiveFilters
              ? 'No donations match these filters.'
              : 'No donations recorded for this year yet.'}
          </p>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {donations.length > 0 && hasActiveFilters
              ? 'Try clearing your filters, or log a new donation.'
              : 'Tap Log Donation above or choose an option below to add items, record a cash gift, or paste a list.'}
          </p>
          <div class="mt-4 flex flex-wrap items-center justify-center gap-2">
            {donations.length > 0 && hasActiveFilters ? (
              <button
                type="button"
                onClick={() => {
                  onTypeFilterChange('all');
                  setSelectedCharityIds([]);
                }}
                class={ui.btnSecondary}
              >
                Clear Filters
              </button>
            ) : (
              <>
                <button type="button" onClick={onAddFirstGoods} class={ui.btnPrimary}>
                  Donate Items
                </button>
                <button type="button" onClick={onAddFirstCash} class={ui.btnSecondary}>
                  Donate Cash
                </button>
                <button type="button" onClick={onAddFirstBulk} class={ui.btnSecondary}>
                  Paste a List
                </button>
              </>
            )}
          </div>
        </div>
      ) : groupByCharity ? (
        <div class="space-y-3.5">
          {groupedByCharity.map((group) => {
            const isCollapsed = Boolean(collapsedCharities[group.cid]);
            return (
              <div key={group.cid} class={`${ui.card} overflow-hidden`}>
                {/* Layer 1: Charity Header (sibling collapse button + Donate button) */}
                <div
                  class={`flex items-center justify-between gap-2 px-4 py-3 ${ui.cardHeader} ${
                    isCollapsed ? '!border-b-0' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleCharityCollapsed(group.cid)}
                    aria-expanded={!isCollapsed}
                    class="flex-1 min-w-0 text-left flex items-start gap-2.5 hover:opacity-90 transition"
                  >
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
                        {group.entries.length} donation{group.entries.length === 1 ? '' : 's'} ·{' '}
                        <span class={`font-bold ${ui.textAccent} tabular-nums`}>
                          {formatCurrency(group.total)}
                        </span>
                        {group.charity?.address ? ` · ${group.charity.address}` : ''}
                      </div>
                    </div>
                  </button>

                  {group.charity && !group.charity.archived && (
                    <button
                      type="button"
                      onClick={() => onDonateCharity(group.charity!)}
                      class="inline-flex items-center gap-1 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 px-2.5 py-1 text-xs font-semibold shrink-0 transition"
                    >
                      <IconPlus class="w-3.5 h-3.5" />
                      <span>Donate</span>
                    </button>
                  )}
                </div>

                {!isCollapsed && (
                  <div class={ui.divider}>
                    {group.entries.map((entry) => renderTimelineEntry(entry, false))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div class={`${ui.card} ${ui.divider}`}>
          {chronologicalEntries.map((entry) => renderTimelineEntry(entry, true))}
        </div>
      )}
    </div>
  );
}
