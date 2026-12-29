import type { CatalogItem } from '../../shared/types';
import { ui } from '../ui';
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
      <div class={`${ui.card} p-10 text-center text-sm text-slate-500 dark:text-slate-400`}>
        Loading Fair Market Value guide…
      </div>
    );
  }

  return (
    <div class={`${ui.card} p-4 sm:p-5`}>
      <div class="mb-4">
        <h2 class="text-base font-bold text-slate-900 dark:text-slate-100">
          Fair Market Value Guide & Explorer
        </h2>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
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
