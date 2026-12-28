import type { CatalogItem } from '../../shared/types';
import { CatalogExplorer } from './CatalogExplorer';

interface ValuationTabProps {
  items: CatalogItem[];
  loading: boolean;
  isAdmin: boolean;
  onDonateItem: (item: CatalogItem) => void;
  onToggleActive: (item: CatalogItem) => void;
}

export function ValuationTab({
  items,
  loading,
  isAdmin,
  onDonateItem,
  onToggleActive,
}: ValuationTabProps) {
  if (loading) {
    return (
      <div class="rounded-2xl bg-white border border-slate-200 p-10 text-center text-sm text-slate-500">
        Loading Fair Market Value guide…
      </div>
    );
  }

  return (
    <div class="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
      <div class="mb-4">
        <h2 class="text-base font-bold text-slate-900">Fair Market Value Guide & Explorer</h2>
        <p class="text-xs text-slate-500 mt-0.5">
          Search by keyword or walk through categories to find items and donate them in one click.
        </p>
      </div>
      <CatalogExplorer
        items={items}
        actionLabel="Donate"
        isAdmin={isAdmin}
        onSelectItem={onDonateItem}
        onToggleActive={onToggleActive}
      />
    </div>
  );
}
