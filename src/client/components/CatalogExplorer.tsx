import { useMemo, useState } from 'preact/hooks';
import type { CatalogItem } from '../../shared/types';
import {
  buildCatalogTree,
  formatCatalogDisplayCategory,
  searchCatalogItems,
} from '../../shared/catalogTree';
import {
  getGuideItemSummary,
  getGuideTierQuantity,
  type BasketItem,
} from '../guideBasket';
import { findTreeNodeByPath, formatCurrency } from '../state';
import { ui } from '../ui';
import { IconArrowLeft, IconClose, IconPlus } from './Icons';
import { Switch } from './Switch';

interface CatalogExplorerProps {
  items: CatalogItem[];
  mode?: 'storefront' | 'picker';
  actionLabel?: string;
  compact?: boolean;
  hideSearch?: boolean;
  isAdmin?: boolean;
  basketItems?: BasketItem[];
  onSelectItem?: (item: CatalogItem) => void;
  onStepTier?: (item: CatalogItem, tier: 'High' | 'Medium', delta: 1 | -1) => void;
  onRequestCustomItem?: (prefillName: string) => void;
  onToggleActive?: (item: CatalogItem) => void;
}

export function CatalogExplorer({
  items,
  mode = 'picker',
  actionLabel = 'Select',
  compact = false,
  hideSearch = false,
  isAdmin = false,
  basketItems = [],
  onSelectItem,
  onStepTier,
  onRequestCustomItem,
  onToggleActive,
}: CatalogExplorerProps) {
  const [query, setQuery] = useState('');
  const [currentPath, setCurrentPath] = useState<string[]>([]);
  const [showArchived, setShowArchived] = useState(false);

  const visibleItems = useMemo(
    () => (showArchived && isAdmin ? items : items.filter((i) => i.active)),
    [items, showArchived, isAdmin]
  );

  const tree = useMemo(() => buildCatalogTree(visibleItems), [visibleItems]);
  const activeNode = useMemo(() => findTreeNodeByPath(tree, currentPath), [tree, currentPath]);

  const searchResults = useMemo(() => {
    const q = query.trim();
    if (hideSearch || !q) return [];
    return searchCatalogItems(visibleItems, q, 61);
  }, [visibleItems, query, hideSearch]);

  const hasMoreSearchResults = searchResults.length > 60;
  const displayedSearchResults = hasMoreSearchResults ? searchResults.slice(0, 60) : searchResults;

  const isSearching = !hideSearch && query.trim().length > 0;
  const hasExactMatch = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return displayedSearchResults.some((i) => i.item.trim().toLowerCase() === q);
  }, [displayedSearchResults, query]);

  const renderTierControl = (item: CatalogItem, tier: 'High' | 'Medium') => {
    const qty = getGuideTierQuantity(basketItems, item.rowIndex, tier);
    const price = tier === 'Medium' ? item.effectiveMedium : item.effectiveHigh;
    const shortLabel = tier === 'Medium' ? 'Med' : 'High';

    return (
      <div
        class={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1 lg:w-[220px] lg:shrink-0 transition ${
          qty > 0
            ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800'
            : 'bg-slate-50/80 dark:bg-slate-800/55 border-slate-200 dark:border-slate-800'
        }`}
      >
        <div class="flex items-baseline gap-2 min-w-0">
          <span class="w-8 shrink-0 text-xs font-semibold text-slate-600 dark:text-slate-300">
            {shortLabel}
          </span>
          <span
            class={`text-[13px] font-bold tabular-nums whitespace-nowrap ${
              qty > 0 ? ui.textAccent : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {formatCurrency(price)}
          </span>
        </div>

        <div class="min-w-[86px] flex justify-end shrink-0">
          {qty > 0 ? (
            <div class="inline-flex items-center gap-0.5 h-[30px] p-0.5 rounded-full bg-emerald-700 text-white shadow-sm tabular-nums">
              <button
                type="button"
                aria-label={`Decrease ${item.item} ${tier}`}
                onClick={() => onStepTier?.(item, tier, -1)}
                class="w-[26px] h-[26px] rounded-full bg-white/15 hover:bg-white/30 text-white font-bold text-sm leading-none flex items-center justify-center transition"
              >
                −
              </button>
              <span class="min-w-[26px] px-0.5 text-center text-xs font-extrabold text-white">
                {qty}
              </span>
              <button
                type="button"
                aria-label={`Increase ${item.item} ${tier}`}
                onClick={() => onStepTier?.(item, tier, 1)}
                class="w-[26px] h-[26px] rounded-full bg-white/15 hover:bg-white/30 text-white font-bold text-sm leading-none flex items-center justify-center transition"
              >
                +
              </button>
            </div>
          ) : (
            <button
              type="button"
              aria-label={`Add ${item.item} ${tier} (${formatCurrency(price)})`}
              onClick={() => onStepTier?.(item, tier, 1)}
              class="w-[30px] h-[30px] rounded-full border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:border-emerald-500 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center transition"
            >
              <IconPlus class="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderItemSum = (totalQuantity: number, totalValue: number, visibilityClass: string) => (
    <div
      aria-label={`${totalQuantity} in basket, ${formatCurrency(totalValue)}`}
      class={`${visibilityClass} items-center justify-end gap-1.5 tabular-nums whitespace-nowrap`}
    >
      <span class="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300">
        {totalQuantity}
      </span>
      <span class={`text-[13px] font-extrabold ${ui.textAccent}`}>
        {formatCurrency(totalValue)}
      </span>
    </div>
  );

  const renderItemRow = (item: CatalogItem, showPath: boolean) => {
    if (mode === 'storefront' && onStepTier) {
      const itemSummary = getGuideItemSummary(basketItems, item.rowIndex);
      const hasAny = itemSummary.totalQuantity > 0;
      return (
        <div
          key={item.rowIndex}
          class={`flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 lg:gap-3 px-3.5 sm:px-4 py-2.5 lg:py-2 transition ${
            hasAny
              ? 'bg-emerald-50/40 dark:bg-emerald-950/25'
              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
          }`}
        >
          <div class="min-w-0 flex-1 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {item.item}
                {!item.active && (
                  <span class="ml-2 text-xs px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                    Hidden
                  </span>
                )}
              </div>
              {showPath && (
                <div class={`text-xs ${ui.textMuted} truncate`}>
                  {formatCatalogDisplayCategory(item)}
                </div>
              )}
            </div>

            <div class="flex items-center gap-2 shrink-0">
              {hasAny && renderItemSum(itemSummary.totalQuantity, itemSummary.totalValue, 'lg:hidden inline-flex')}
              {isAdmin && onToggleActive && !compact && (
                <button
                  type="button"
                  onClick={() => onToggleActive(item)}
                  class={`${ui.btnSecondary} !px-2 !py-1 !text-xs shrink-0`}
                >
                  {item.active ? 'Hide' : 'Restore'}
                </button>
              )}
            </div>
          </div>

          <div class="hidden lg:flex items-center justify-end w-[124px] shrink-0">
            {hasAny && renderItemSum(itemSummary.totalQuantity, itemSummary.totalValue, 'inline-flex')}
          </div>

          <div class="flex flex-col lg:flex-row gap-1.5 lg:gap-2 shrink-0">
            {renderTierControl(item, 'High')}
            {renderTierControl(item, 'Medium')}
          </div>
        </div>
      );
    }

    return (
      <div
        key={item.rowIndex}
        class="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50"
      >
        <div class="min-w-0">
          <div class="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
            {item.item}
            {!item.active && (
              <span class="ml-2 text-xs px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                Hidden
              </span>
            )}
          </div>
          {showPath && (
            <div class="text-xs text-slate-500 dark:text-slate-400 truncate">
              {formatCatalogDisplayCategory(item)}
            </div>
          )}
        </div>
        <div class="flex items-center gap-2.5 shrink-0">
          <div class="text-right tabular-nums">
            <div class={`text-xs font-semibold ${ui.textAccent}`}>
              High {formatCurrency(item.effectiveHigh)}
            </div>
            <div class="text-xs text-slate-500 dark:text-slate-400">
              Med {formatCurrency(item.effectiveMedium)}
            </div>
          </div>
          {isAdmin && onToggleActive && !compact && (
            <button
              type="button"
              onClick={() => onToggleActive(item)}
              class={`${ui.btnSecondary} !px-2 !py-1 !text-xs`}
            >
              {item.active ? 'Hide' : 'Restore'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onSelectItem?.(item)}
            class="rounded-lg bg-emerald-50 dark:bg-emerald-950/70 hover:bg-emerald-100 dark:hover:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 font-semibold text-xs px-3 py-1.5 transition"
          >
            {actionLabel}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div class="space-y-4">
      {!hideSearch && (
        <div class="flex flex-wrap items-center gap-2.5">
          <div class="relative flex-1 min-w-[200px]">
            <input
              type="text"
              value={query}
              onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
              placeholder="Search items (e.g. end table, dress shirt, bike)…"
              class={`${ui.input} pr-9`}
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
              >
                <IconClose class="w-4 h-4" />
              </button>
            )}
          </div>

          {onRequestCustomItem && (
            <button
              type="button"
              onClick={() => onRequestCustomItem(query.trim())}
              class={`${ui.btnSecondary} !py-2 !px-3 !text-xs shrink-0`}
            >
              <IconPlus class="w-3.5 h-3.5" />
              <span>Custom</span>
            </button>
          )}

          {isAdmin && !compact && (
            <div class="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
              <Switch checked={showArchived} onChange={setShowArchived} label="Show hidden items" />
              <span>Show hidden</span>
            </div>
          )}
        </div>
      )}

      {isSearching ? (
        <div class="space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setCurrentPath([]);
              }}
              class={`${ui.btnSecondary} !py-1.5 !px-3 !text-xs`}
            >
              <IconArrowLeft class="w-3.5 h-3.5" />
              <span>Back to all categories</span>
            </button>
            <span class={`text-xs font-medium ${ui.textMuted} tabular-nums`}>
              {displayedSearchResults.length === 0
                ? 'No matches'
                : hasMoreSearchResults
                  ? 'Showing top 60 matches'
                  : `${displayedSearchResults.length} item${displayedSearchResults.length === 1 ? '' : 's'} found`}
            </span>
          </div>

          <div
            class={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 ${ui.divider}${
              compact ? ' max-h-[320px] overflow-y-auto overscroll-contain' : ' overflow-hidden'
            }`}
          >
            {displayedSearchResults.length === 0 ? (
              <div class="p-6 text-center space-y-3">
                <div class="text-sm text-slate-600 dark:text-slate-300">
                  No Valuation Guide items match &ldquo;{query.trim()}&rdquo;.
                </div>
                <div class="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setCurrentPath([]);
                    }}
                    class={`${ui.btnSecondary} !py-1.5 !px-3.5 !text-xs`}
                  >
                    <IconArrowLeft class="w-3.5 h-3.5" />
                    <span>Browse all categories</span>
                  </button>
                  {onRequestCustomItem && (
                    <button
                      type="button"
                      onClick={() => onRequestCustomItem(query.trim())}
                      class={`${ui.btnPrimary} !py-1.5 !px-3.5 !text-xs`}
                    >
                      <IconPlus class="w-3.5 h-3.5" />
                      <span>Add &ldquo;{query.trim()}&rdquo; as custom item</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                {displayedSearchResults.map((item) => renderItemRow(item, true))}
                {onRequestCustomItem && !hasExactMatch && (
                  <button
                    type="button"
                    onClick={() => onRequestCustomItem(query.trim())}
                    class="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left bg-slate-50/80 dark:bg-slate-800/40 hover:bg-emerald-50/60 dark:hover:bg-emerald-950/40 transition"
                  >
                    <span class={`inline-flex items-center gap-1 text-xs font-semibold ${ui.textAccent}`}>
                      <IconPlus class="w-3.5 h-3.5 shrink-0" />
                      <span>Add &ldquo;{query.trim()}&rdquo; as custom item</span>
                    </span>
                    <span class={`text-xs ${ui.textMuted}`}>Set $ price</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        <div class="space-y-3">
          <nav aria-label="Category breadcrumb" class="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setCurrentPath([])}
              class={`px-2 py-1 rounded-md font-medium ${
                currentPath.length === 0
                  ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              All Categories
            </button>
            {currentPath.map((seg, idx) => (
              <span key={`${seg}-${idx}`} class="flex items-center gap-1.5">
                <span class="text-slate-400">/</span>
                <button
                  type="button"
                  onClick={() => setCurrentPath(currentPath.slice(0, idx + 1))}
                  class={`px-2 py-1 rounded-md font-medium ${
                    idx === currentPath.length - 1
                      ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {seg}
                </button>
              </span>
            ))}
          </nav>

          {activeNode.children.length > 0 && (
            <div
              class={`grid gap-2.5 ${
                compact ? 'grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
              }`}
            >
              {activeNode.children.map((child) => (
                <button
                  key={child.name}
                  type="button"
                  onClick={() => setCurrentPath(child.path)}
                  class="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-400 dark:hover:border-emerald-700 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/30 px-3.5 py-2.5 text-left transition"
                >
                  <span class="text-sm font-medium text-slate-800 dark:text-slate-100 truncate pr-2">
                    {child.name}
                  </span>
                  <span class="text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 rounded-full px-2 py-0.5 shrink-0">
                    {child.totalItemCount}
                  </span>
                </button>
              ))}
            </div>
          )}

          {activeNode.items.length > 0 && (
            <div
              class={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 ${ui.divider}${
                compact ? ' max-h-[300px] overflow-y-auto overscroll-contain' : ' overflow-hidden'
              }`}
            >
              {activeNode.items.map((item) => renderItemRow(item, false))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
