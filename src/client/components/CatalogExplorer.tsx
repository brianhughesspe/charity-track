import { useMemo, useState } from 'preact/hooks';
import type { CatalogItem } from '../../shared/types';
import { buildCatalogTree, searchCatalogItems } from '../../shared/catalogTree';
import { findTreeNodeByPath, formatCurrency } from '../state';
import { ui } from '../ui';
import { IconClose } from './Icons';
import { Switch } from './Switch';

interface CatalogExplorerProps {
  items: CatalogItem[];
  actionLabel?: string;
  compact?: boolean;
  isAdmin?: boolean;
  onSelectItem: (item: CatalogItem) => void;
  onToggleActive?: (item: CatalogItem) => void;
}

export function CatalogExplorer({
  items,
  actionLabel = 'Donate',
  compact = false,
  isAdmin = false,
  onSelectItem,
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
    if (!q) return [];
    return searchCatalogItems(visibleItems, q, 60);
  }, [visibleItems, query]);

  const isSearching = query.trim().length > 0;

  return (
    <div class="space-y-4">
      <div class="flex flex-wrap items-center gap-3">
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

        {isAdmin && !compact && (
          <div class="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
            <Switch checked={showArchived} onChange={setShowArchived} label="Show hidden items" />
            <span>Show hidden</span>
          </div>
        )}
      </div>

      {isSearching ? (
        <div class={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 ${ui.divider} max-h-[420px] overflow-y-auto overscroll-contain`}>
          {searchResults.length === 0 ? (
            <div class="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
              No valuation items match &ldquo;{query}&rdquo;.
            </div>
          ) : (
            searchResults.map((item) => (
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
                  <div class="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {item.path.join(' › ')}
                  </div>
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
                    onClick={() => onSelectItem(item)}
                    class="rounded-lg bg-emerald-50 dark:bg-emerald-950/70 hover:bg-emerald-100 dark:hover:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 font-semibold text-xs px-3 py-1.5 transition"
                  >
                    {actionLabel}
                  </button>
                </div>
              </div>
            ))
          )}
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
            <div class={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 ${ui.divider} max-h-[360px] overflow-y-auto overscroll-contain`}>
              {activeNode.items.map((item) => (
                <div
                  key={item.rowIndex}
                  class="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                >
                  <div class="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {item.item}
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
                      onClick={() => onSelectItem(item)}
                      class="rounded-lg bg-emerald-50 dark:bg-emerald-950/70 hover:bg-emerald-100 dark:hover:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 font-semibold text-xs px-3 py-1.5 transition"
                    >
                      {actionLabel}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
