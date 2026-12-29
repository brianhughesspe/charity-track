import type {
  CatalogItem,
  DonationInput,
  DonationRecord,
  GoodsQuality,
} from '../shared/types';
import { round2 } from '../shared/validation';
import { normalizeYmdDate, todayIsoDate } from './state';

export interface BasketItem {
  lineId: string;
  donationId?: string;
  expectedUpdatedAt?: string;
  catalogItem: CatalogItem | null;
  itemName: string;
  category: string;
  quality: GoodsQuality;
  quantity: number;
  unitFmv: number;
  isCustomItem: boolean;
  notes: string;
}

export interface BasketState {
  editingBatchId: string | null;
  originalDonationIds: string[];
  charityId: string;
  donationDate: string;
  receiptRef: string;
  items: BasketItem[];
}

export function generateClientBatchId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `b_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createEmptyBasket(defaultDate: string = todayIsoDate()): BasketState {
  return {
    editingBatchId: null,
    originalDonationIds: [],
    charityId: '',
    donationDate: defaultDate,
    receiptRef: '',
    items: [],
  };
}

export function deriveQualityForCatalogFmv(
  catalogItem: CatalogItem | null,
  fmv: number
): GoodsQuality {
  if (!catalogItem) return 'Custom';
  if (round2(fmv) === round2(catalogItem.effectiveHigh)) return 'High';
  if (round2(fmv) === round2(catalogItem.effectiveMedium)) return 'Medium';
  return 'Custom';
}

export function loadBasketFromExistingDropOff(
  rows: DonationRecord[],
  catalog: CatalogItem[],
  fallbackBatchId: string
): BasketState {
  if (rows.length === 0) return createEmptyBasket();
  const first = rows[0];
  const batchId = (first.batchId || '').trim() || fallbackBatchId;
  const catalogByLowerName = new Map<string, CatalogItem>();
  for (const c of catalog) {
    const key = c.item.trim().toLowerCase();
    if (!catalogByLowerName.has(key)) catalogByLowerName.set(key, c);
  }

  const items: BasketItem[] = rows.map((r) => {
    const matched = catalogByLowerName.get(r.itemName.trim().toLowerCase()) ?? null;
    const fmv = r.unitFmv ?? 0;
    const quality: GoodsQuality =
      r.quality === 'High' || r.quality === 'Medium' || r.quality === 'Custom'
        ? r.quality
        : deriveQualityForCatalogFmv(matched, fmv);
    return {
      lineId: `existing:${r.donationId}`,
      donationId: r.donationId,
      expectedUpdatedAt: r.updatedAt,
      catalogItem: matched,
      itemName: r.itemName,
      category: r.category || matched?.category || '',
      quality,
      quantity: r.quantity ?? 1,
      unitFmv: fmv,
      isCustomItem: !matched,
      notes: r.notes || '',
    };
  });

  return {
    editingBatchId: batchId,
    originalDonationIds: rows.map((r) => r.donationId),
    charityId: first.charityId,
    donationDate: normalizeYmdDate(first.donationDate) || todayIsoDate(),
    receiptRef: first.receiptRef || '',
    items,
  };
}

function findMatchingTierLineIndex(
  items: BasketItem[],
  rowIndex: number,
  tier: 'High' | 'Medium'
): number {
  return items.findIndex(
    (item) => item.catalogItem?.rowIndex === rowIndex && item.quality === tier
  );
}

export function getGuideTierQuantity(
  items: BasketItem[],
  rowIndex: number,
  tier: 'High' | 'Medium'
): number {
  let total = 0;
  for (const item of items) {
    if (item.catalogItem?.rowIndex === rowIndex && item.quality === tier && item.quantity > 0) {
      total += item.quantity;
    }
  }
  return total;
}

export function stepGuideCatalogTier(
  state: BasketState,
  catalogItem: CatalogItem,
  tier: 'High' | 'Medium',
  delta: 1 | -1
): BasketState {
  const idx = findMatchingTierLineIndex(state.items, catalogItem.rowIndex, tier);
  if (idx >= 0) {
    const existing = state.items[idx];
    const nextQty = Math.min(10000, Math.max(0, existing.quantity + delta));
    if (nextQty === 0 && !existing.donationId) {
      return {
        ...state,
        items: state.items.filter((_, i) => i !== idx),
      };
    }
    return {
      ...state,
      items: state.items.map((it, i) => (i === idx ? { ...it, quantity: nextQty } : it)),
    };
  }

  if (delta <= 0) return state;
  const fmv = tier === 'Medium' ? catalogItem.effectiveMedium : catalogItem.effectiveHigh;
  const lineId = `cat:${catalogItem.rowIndex}:${tier}:${Date.now().toString(36)}:${Math.random()
    .toString(36)
    .slice(2, 6)}`;
  const created: BasketItem = {
    lineId,
    catalogItem,
    itemName: catalogItem.item,
    category: catalogItem.category,
    quality: tier,
    quantity: 1,
    unitFmv: fmv,
    isCustomItem: false,
    notes: '',
  };
  return {
    ...state,
    items: [...state.items, created],
  };
}

export function stepCheckoutItemQty(
  state: BasketState,
  lineId: string,
  delta: number
): BasketState {
  return {
    ...state,
    items: state.items.map((item) =>
      item.lineId === lineId
        ? { ...item, quantity: Math.min(10000, Math.max(0, item.quantity + delta)) }
        : item
    ),
  };
}

export function removeBasketLine(state: BasketState, lineId: string): BasketState {
  return {
    ...state,
    items: state.items.filter((item) => item.lineId !== lineId),
  };
}

export function setBasketLineCondition(
  state: BasketState,
  lineId: string,
  cond: 'High' | 'Medium'
): BasketState {
  return {
    ...state,
    items: state.items.map((item) => {
      if (item.lineId !== lineId || !item.catalogItem) return item;
      const nextFmv =
        cond === 'Medium' ? item.catalogItem.effectiveMedium : item.catalogItem.effectiveHigh;
      return { ...item, quality: cond, unitFmv: nextFmv };
    }),
  };
}

export function setBasketLineFmv(
  state: BasketState,
  lineId: string,
  fmv: number
): BasketState {
  const safeFmv = Number.isFinite(fmv) ? fmv : 0;
  return {
    ...state,
    items: state.items.map((item) => {
      if (item.lineId !== lineId) return item;
      return {
        ...item,
        unitFmv: safeFmv,
        quality: deriveQualityForCatalogFmv(item.catalogItem, safeFmv),
      };
    }),
  };
}

export function setBasketLineNotes(
  state: BasketState,
  lineId: string,
  notes: string
): BasketState {
  return {
    ...state,
    items: state.items.map((item) => (item.lineId === lineId ? { ...item, notes } : item)),
  };
}

export function addCustomItemToBasket(
  state: BasketState,
  input: { itemName: string; quantity: number; unitFmv: number; notes?: string }
): BasketState {
  const name = input.itemName.trim();
  const qty = Math.min(10000, Math.max(1, Math.trunc(input.quantity) || 1));
  const fmv = round2(Number(input.unitFmv) || 0);
  const lineId = `custom:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 7)}`;
  const created: BasketItem = {
    lineId,
    catalogItem: null,
    itemName: name,
    category: '',
    quality: 'Custom',
    quantity: qty,
    unitFmv: fmv,
    isCustomItem: true,
    notes: input.notes?.trim() || '',
  };
  return {
    ...state,
    items: [...state.items, created],
  };
}

export function computeBasketTotals(items: BasketItem[]): {
  activeLineCount: number;
  zeroLineCount: number;
  totalQuantity: number;
  totalValue: number;
} {
  let activeLineCount = 0;
  let zeroLineCount = 0;
  let totalQuantity = 0;
  let totalValue = 0;
  for (const item of items) {
    if (item.quantity > 0) {
      activeLineCount++;
      totalQuantity += item.quantity;
      const fmv = Number.isFinite(item.unitFmv) && item.unitFmv > 0 ? item.unitFmv : 0;
      totalValue += round2(item.quantity * fmv);
    } else {
      zeroLineCount++;
    }
  }
  return {
    activeLineCount,
    zeroLineCount,
    totalQuantity,
    totalValue: round2(totalValue),
  };
}

export function buildBasketSyncPayload(
  state: BasketState,
  newBatchId: string
): { inputs: DonationInput[]; deleteIds: string[]; batchId: string } {
  const batchId = state.editingBatchId || newBatchId;
  const activeItems = state.items.filter((item) => item.quantity > 0);
  const keptDonationIds = new Set(
    activeItems.map((item) => item.donationId).filter((id): id is string => Boolean(id))
  );
  const deleteIds = state.originalDonationIds.filter((id) => !keptDonationIds.has(id));

  const inputs: DonationInput[] = activeItems.map((item) => ({
    ...(item.donationId ? { donationId: item.donationId } : {}),
    ...(item.expectedUpdatedAt ? { expectedUpdatedAt: item.expectedUpdatedAt } : {}),
    charityId: state.charityId,
    donationDate: state.donationDate,
    type: 'goods',
    itemName: item.itemName.trim(),
    category: item.category,
    quality: item.quality,
    quantity: item.quantity,
    unitFmv: item.unitFmv,
    receiptRef: state.receiptRef,
    notes: item.notes,
    batchId,
    isCustomItem: item.isCustomItem,
  }));

  return { inputs, deleteIds, batchId };
}

export function hasBasketConflict(
  state: BasketState,
  nextCharityId: string,
  nextEditingBatchId: string | null
): boolean {
  const hasItems = state.items.some((i) => i.quantity > 0) || state.editingBatchId !== null;
  if (!hasItems) return false;

  // Opening an existing drop-off for edit when already holding a different basket
  if (nextEditingBatchId !== null) {
    if (state.editingBatchId === nextEditingBatchId) return false;
    return true;
  }

  // Starting a new basket for a charity while currently editing an existing drop-off
  if (state.editingBatchId !== null) return true;

  // Switching from one assigned charity to a different charity
  if (state.charityId && nextCharityId && state.charityId !== nextCharityId) {
    return true;
  }

  return false;
}
