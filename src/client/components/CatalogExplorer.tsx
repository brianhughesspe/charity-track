import { useMemo, useState } from 'preact/hooks';
import type { CatalogItem } from '../../shared/types';
import { buildCatalogTree, searchCatalogItems } from '../../shared/catalogTree';
import { findTreeNodeByPath, formatCurrency } from '../state';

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
        <div class="relative flex-1 min-w-[220px]">
          <input
            type="text"
            value={query}
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
            placeholder="Search items (e.g. end table, dress shirt, bike)…"
            class="w-full rounded-xl border border-slate-200 bg-white pl-3.5 pr-9 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              class="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-sm px-1"
            >
              ✕
            </button>
          )}
        </div>

        {isAdmin && !compact && (
          <label class="inline-flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived((e.target as HTMLInputElement).checked)}
              class="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            Show hidden items
          </label>
        )}
      </div>

      {isSearching ? (
        <div class="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
          {searchResults.length === 0 ? (
            <div class="p-6 text-center text-sm text-slate-500">
              No valuation items match &ldquo;{query}&rdquo;.
            </div>
          ) : (
            searchResults.map((item) => (
              <div
                key={item.rowIndex}
                class="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50"
              >
                <div class="min-w-0">
                  <div class="text-sm font-medium text-slate-900 truncate">
                    {item.item}
                    {!item.active && (
                      <span class="ml-2 text-xs px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                        Hidden
                      </span>
                    )}
                  </div>
                  <div class="text-xs text-slate-500 truncate">{item.path.join(' › ')}</div>
                </div>
                <div class="flex items-center gap-3 shrink-0">
                  <div class="text-right tabular-nums">
                    <div class="text-xs font-semibold text-emerald-700">
                      High {formatCurrency(item.effectiveHigh)}
                    </div>
                    <div class="text-xs text-slate-500">
                      Med {formatCurrency(item.effectiveMedium)}
                    </div>
                  </div>
                  {isAdmin && onToggleActive && !compact && (
                    <button
                      type="button"
                      onClick={() => onToggleActive(item)}
                      class="text-xs text-slate-500 hover:text-slate-900 px-2 py-1 rounded border border-slate-200"
                    >
                      {item.active ? 'Hide' : 'Restore'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onSelectItem(item)}
                    class="rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-semibold text-xs px-3 py-1.5 transition"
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
          {/* Breadcrumbs */}
          <nav aria-label="Category breadcrumb" class="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setCurrentPath([])}
              class={`px-2 py-1 rounded-md font-medium ${
                currentPath.length === 0
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              All Categories
            </button>
            {currentPath.map((seg, idx) => (
              <span key={`${seg}-${idx}`} class="flex items-center gap-1.5">
                <span class="text-slate-400">›</span>
                <button
                  type="button"
                  onClick={() => setCurrentPath(currentPath.slice(0, idx + 1))}
                  class={`px-2 py-1 rounded-md font-medium ${
                    idx === currentPath.length - 1
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {seg}
                </button>
              </span>
            ))}
          </nav>

          {/* Subcategory folder tiles */}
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
                  class="flex items-center justify-between rounded-xl border border-slate-200 bg-white hover:border-emerald-300 hover:bg-emerald-50/30 px-3.5 py-2.5 text-left transition"
                >
                  <span class="text-sm font-medium text-slate-800 truncate pr-2">{child.name}</span>
                  <span class="text-xs font-semibold text-slate-500 bg-slate-100 rounded-full px-2 py-0.5 shrink-0">
                    {child.totalItemCount}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Leaf items at this node */}
          {activeNode.items.length > 0 && (
            <div class="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 max-h-[360px] overflow-y-auto">
              {activeNode.items.map((item) => (
                <div
                  key={item.rowIndex}
                  class="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50"
                >
                  <div class="text-sm font-medium text-slate-900 truncate">{item.item}</div>
                  <div class="flex items-center gap-3 shrink-0">
                    <div class="text-right tabular-nums">
                      <div class="text-xs font-semibold text-emerald-700">
                        High {formatCurrency(item.effectiveHigh)}
                      </div>
                      <div class="text-xs text-slate-500">
                        Med {formatCurrency(item.effectiveMedium)}
                      </div>
                    </div>
                    {isAdmin && onToggleActive && !compact && (
                      <button
                        type="button"
                        onClick={() => onToggleActive(item)}
                        class="text-xs text-slate-500 hover:text-slate-900 px-2 py-1 rounded border border-slate-200"
                      >
                        {item.active ? 'Hide' : 'Restore'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectItem(item)}
                      class="rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-semibold text-xs px-3 py-1.5 transition"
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
