import { useRef, useState } from 'preact/hooks';
import type { CatalogItem, CharityRecord } from '../../shared/types';
import { parseCurrencyDraft } from '../currency';
import { computeBasketTotals, type BasketState } from '../guideBasket';
import { formatCurrency, formatDisplayDate } from '../state';
import { ui } from '../ui';
import { CatalogExplorer } from './CatalogExplorer';
import { CurrencyInput } from './CurrencyInput';
import { IconBasket, IconClose } from './Icons';

interface ValuationTabProps {
  items: CatalogItem[];
  loading: boolean;
  isAdmin: boolean;
  charities: CharityRecord[];
  basket: BasketState;
  onStepTier: (item: CatalogItem, tier: 'High' | 'Medium', delta: 1 | -1) => void;
  onAddCustomItem: (input: { itemName: string; quantity: number; unitFmv: number }) => void;
  onClearBasketCharity: () => void;
  onLogCashForCharity: (charityId: string) => void;
  onOpenCheckout: () => void;
  onToggleActive: (item: CatalogItem) => void;
}

export function ValuationTab({
  items,
  loading,
  isAdmin,
  charities,
  basket,
  onStepTier,
  onAddCustomItem,
  onClearBasketCharity,
  onLogCashForCharity,
  onOpenCheckout,
  onToggleActive,
}: ValuationTabProps) {
  const [customOpen, setCustomOpen] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customQty, setCustomQty] = useState('1');
  const [customFmvStr, setCustomFmvStr] = useState('');
  const [customError, setCustomError] = useState('');
  const customDrawerRef = useRef<HTMLDivElement>(null);

  if (loading) {
    return (
      <div class={`${ui.card} p-10 text-center text-sm text-slate-500 dark:text-slate-400`}>
        Loading Fair Market Value guide…
      </div>
    );
  }

  const activeCharity = charities.find((c) => c.charityId === basket.charityId) ?? null;
  const totals = computeBasketTotals(basket.items);
  const isEditing = basket.editingBatchId !== null;
  const showStickyBar = basket.items.length > 0 || isEditing;

  const handleOpenCustom = (prefill: string) => {
    setCustomName(prefill);
    setCustomQty('1');
    setCustomFmvStr('');
    setCustomError('');
    setCustomOpen(true);
    setTimeout(() => {
      customDrawerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 0);
  };

  const handleSubmitCustom = () => {
    const name = customName.trim();
    const qty = Number(customQty);
    const fmv = parseCurrencyDraft(customFmvStr);
    if (!name) {
      setCustomError('Enter an item description.');
      return;
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > 10000) {
      setCustomError('Quantity must be a whole number between 1 and 10,000.');
      return;
    }
    if (fmv === null || fmv < 0.01 || fmv > 100000) {
      setCustomError('Unit FMV must be between $0.01 and $100,000.00.');
      return;
    }
    onAddCustomItem({ itemName: name, quantity: qty, unitFmv: fmv });
    setCustomOpen(false);
    setCustomName('');
    setCustomQty('1');
    setCustomFmvStr('');
    setCustomError('');
  };

  return (
    <>
      <div class={`${ui.card} p-4 sm:p-5 space-y-4 ${showStickyBar ? 'mb-24 sm:mb-20' : ''}`}>
        <div>
          <h2 class="text-base font-bold text-slate-900 dark:text-slate-100">
            Fair Market Value Guide
          </h2>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Tap High or Med directly on any item to add it to your donation basket.
          </p>
        </div>

        {isEditing ? (
          <div class="rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div class="text-xs font-semibold text-amber-800 dark:text-amber-300">
              Editing drop-off: {activeCharity?.name || 'Charity'} ·{' '}
              {formatDisplayDate(basket.donationDate)}
            </div>
            <button
              type="button"
              onClick={onOpenCheckout}
              class={`${ui.btnSecondary} !py-1 !px-2.5 !text-xs`}
            >
              Back to Basket
            </button>
          </div>
        ) : (
          activeCharity && (
            <div class={`${ui.alertSuccess} flex flex-wrap items-center justify-between gap-2`}>
              <span class="font-semibold">Donating to: {activeCharity.name}</span>
              <div class="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onLogCashForCharity(activeCharity.charityId)}
                  class="text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:underline"
                >
                  Log Cash instead
                </button>
                <button
                  type="button"
                  onClick={onClearBasketCharity}
                  aria-label="Clear selected charity"
                  class="text-emerald-700 dark:text-emerald-300 hover:text-slate-900 dark:hover:text-white p-0.5"
                >
                  <IconClose class="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )
        )}

        {customOpen && (
          <div ref={customDrawerRef} class={`${ui.surfaceSubtle} p-3.5 space-y-3`}>
            <div class="flex items-center justify-between">
              <span class="text-xs font-bold text-slate-900 dark:text-slate-100">
                Add Custom Item to Basket
              </span>
              <button
                type="button"
                onClick={() => setCustomOpen(false)}
                aria-label="Close custom item form"
                class={ui.btnGhost}
              >
                <IconClose class="w-3.5 h-3.5" />
              </button>
            </div>
            {customError && <div class={ui.alertError}>{customError}</div>}
            <div>
              <label class={ui.label}>Item Description *</label>
              <input
                type="text"
                value={customName}
                onInput={(e) => setCustomName((e.target as HTMLInputElement).value)}
                placeholder="e.g. Standing Desk Converter"
                class={ui.input}
              />
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class={ui.label}>Quantity *</label>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  step={1}
                  value={customQty}
                  onInput={(e) => setCustomQty((e.target as HTMLInputElement).value)}
                  class={`${ui.input} tabular-nums`}
                />
              </div>
              <div>
                <label class={ui.label}>Unit FMV *</label>
                <CurrencyInput
                  value={customFmvStr}
                  onValueChange={setCustomFmvStr}
                  ariaLabel="Custom item unit FMV"
                />
              </div>
            </div>
            <p class={`text-[11px] ${ui.textMuted}`}>
              Added to your basket — saved and queued as a Valuation Guide suggestion when you
              complete checkout.
            </p>
            <div class="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCustomOpen(false)}
                class={`${ui.btnSecondary} !py-1.5 !text-xs`}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSubmitCustom}
                class={`${ui.btnPrimary} !py-1.5 !text-xs`}
              >
                Add to Basket
              </button>
            </div>
          </div>
        )}

        <CatalogExplorer
          items={items}
          mode="storefront"
          isAdmin={isAdmin}
          basketItems={basket.items}
          onStepTier={onStepTier}
          onRequestCustomItem={handleOpenCustom}
          onToggleActive={onToggleActive}
        />
      </div>

      {showStickyBar && (
        <div class="fixed bottom-[calc(62px+env(safe-area-inset-bottom))] sm:bottom-5 left-3 right-3 sm:left-auto sm:right-6 sm:w-[410px] z-[35] rounded-2xl bg-slate-900 dark:bg-emerald-950 text-white border border-slate-700/80 dark:border-emerald-600 px-3.5 py-2.5 shadow-xl flex items-center justify-between gap-3">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="relative w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-300 flex items-center justify-center shrink-0">
              <IconBasket class="w-4 h-4" />
              <span class="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-500 text-[10px] font-bold text-slate-950 flex items-center justify-center tabular-nums">
                {totals.totalQuantity}
              </span>
            </div>
            <div class="min-w-0">
              <div class="text-sm font-bold tabular-nums">
                {totals.totalQuantity} item{totals.totalQuantity === 1 ? '' : 's'} ·{' '}
                {formatCurrency(totals.totalValue)}
              </div>
              <div class="text-[11px] text-slate-300 dark:text-emerald-200 truncate">
                {isEditing
                  ? `Editing ${activeCharity?.name || 'drop-off'}`
                  : activeCharity?.name || 'Choose charity at checkout'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenCheckout}
            class="rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs px-3.5 py-2 whitespace-nowrap shrink-0 transition"
          >
            {isEditing ? 'Review Edit' : 'Checkout'}
          </button>
        </div>
      )}
    </>
  );
}
