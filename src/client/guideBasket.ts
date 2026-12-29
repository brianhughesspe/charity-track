import type {
  CatalogItem,
  DonationInput,
  DonationRecord,
  GoodsQuality,
} from '../shared/types';
import {
  buildCatalogMatchIndex,
  findCatalogMatchForDonation,
  formatCatalogDisplayCategory,
} from '../shared/catalogTree';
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
  editingSourceKey?: string | null;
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
    editingSourceKey: null,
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
  fallbackBatchId: string,
  sourceKey: string | null = null
): BasketState {
  if (rows.length === 0) return createEmptyBasket();
  const first = rows[0];
  const existingBatch = (first.batchId || '').trim();
  const batchId = existingBatch || fallbackBatchId;
  const matchIndex = buildCatalogMatchIndex(catalog);

  const items: BasketItem[] = rows.map((r) => {
    const rawCat = (r.category || '').trim();
    const fmv = r.unitFmv ?? 0;
    const matched = findCatalogMatchForDonation(matchIndex, {
      itemName: r.itemName,
      category: rawCat,
      unitFmv: r.unitFmv,
      isCustom: rawCat === '' && r.quality === 'Custom' && !r.sourceKey,
    });
    const quality: GoodsQuality = matched
      ? deriveQualityForCatalogFmv(matched, fmv)
      : 'Custom';
    return {
      lineId: `existing:${r.donationId}`,
      donationId: r.donationId,
      expectedUpdatedAt: r.updatedAt,
      catalogItem: matched,
      itemName: r.itemName,
      category: matched ? formatCatalogDisplayCategory(matched) : rawCat,
      quality,
      quantity: r.quantity ?? 1,
      unitFmv: fmv,
      isCustomItem: !matched,
      notes: r.notes || '',
    };
  });

  const nonEmptyReceipt = rows.find((r) => (r.receiptRef || '').trim())?.receiptRef || '';

  return {
    editingBatchId: batchId,
    editingSourceKey: sourceKey ?? (existingBatch ? `batch:${existingBatch}` : null),
    originalDonationIds: rows.map((r) => r.donationId),
    charityId: first.charityId,
    donationDate: normalizeYmdDate(first.donationDate) || todayIsoDate(),
    receiptRef: nonEmptyReceipt,
    items,
  };
}

function findMatchingTierLineIndex(
  items: BasketItem[],
  catalogItem: CatalogItem,
  tier: 'High' | 'Medium',
  delta: 1 | -1
): number {
  const tierFmv = round2(
    tier === 'Medium' ? catalogItem.effectiveMedium : catalogItem.effectiveHigh
  );
  if (delta < 0) {
    // Decrement an active (>0) line, preferring exact tier FMV from the end
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (
        it.catalogItem?.rowIndex === catalogItem.rowIndex &&
        it.quality === tier &&
        it.quantity > 0 &&
        round2(it.unitFmv) === tierFmv
      ) {
        return i;
      }
    }
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (
        it.catalogItem?.rowIndex === catalogItem.rowIndex &&
        it.quality === tier &&
        it.quantity > 0
      ) {
        return i;
      }
    }
    return -1;
  }

  // Increment: prefer exact tier FMV match, then any matching (rowIndex, tier) line
  const exactIdx = items.findIndex(
    (it) =>
      it.catalogItem?.rowIndex === catalogItem.rowIndex &&
      it.quality === tier &&
      round2(it.unitFmv) === tierFmv
  );
  if (exactIdx >= 0) return exactIdx;
  return items.findIndex(
    (it) => it.catalogItem?.rowIndex === catalogItem.rowIndex && it.quality === tier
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

export interface GuideItemSummary {
  totalQuantity: number;
  totalValue: number;
}

/**
 * Computes combined active quantity and dollar total for a single Valuation Guide catalog item
 * across all High, Medium, and custom-price lines currently in the basket.
 */
export function getGuideItemSummary(
  items: BasketItem[],
  rowIndex: number
): GuideItemSummary {
  let totalQuantity = 0;
  let totalValue = 0;
  for (const item of items) {
    if (item.catalogItem?.rowIndex === rowIndex && item.quantity > 0) {
      totalQuantity += item.quantity;
      const fmv = Number.isFinite(item.unitFmv) && item.unitFmv > 0 ? item.unitFmv : 0;
      totalValue = round2(totalValue + round2(item.quantity * fmv));
    }
  }
  return { totalQuantity, totalValue: round2(totalValue) };
}

export function stepGuideCatalogTier(
  state: BasketState,
  catalogItem: CatalogItem,
  tier: 'High' | 'Medium',
  delta: 1 | -1
): BasketState {
  const idx = findMatchingTierLineIndex(state.items, catalogItem, tier, delta);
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
    category: formatCatalogDisplayCategory(catalogItem),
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
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return {
    ...state,
    items: state.items.map((item) =>
      item.lineId === lineId
        ? { ...item, quantity: Math.min(10000, Math.max(0, item.quantity + step)) }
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

/**
 * Replaces a basket line's matched catalog item in place while preserving lineId, donationId,
 * expectedUpdatedAt, quantity, and notes. Preserves Medium tier if currently Medium; otherwise High.
 */
export function replaceBasketLineCatalogItem(
  state: BasketState,
  lineId: string,
  nextCatalogItem: CatalogItem
): BasketState {
  return {
    ...state,
    items: state.items.map((item) => {
      if (item.lineId !== lineId) return item;
      const nextQuality: GoodsQuality = item.quality === 'Medium' ? 'Medium' : 'High';
      const nextFmv =
        nextQuality === 'Medium' ? nextCatalogItem.effectiveMedium : nextCatalogItem.effectiveHigh;
      return {
        ...item,
        catalogItem: nextCatalogItem,
        itemName: nextCatalogItem.item,
        category: formatCatalogDisplayCategory(nextCatalogItem),
        quality: nextQuality,
        unitFmv: nextFmv,
        isCustomItem: false,
      };
    }),
  };
}

/**
 * Converts a basket line to a custom item with a new description while preserving unitFmv,
 * quantity, donationId, expectedUpdatedAt, and notes. Ignores blank names.
 */
export function replaceBasketLineCustomName(
  state: BasketState,
  lineId: string,
  nextName: string
): BasketState {
  const trimmed = nextName.trim();
  if (!trimmed) return state;
  return {
    ...state,
    items: state.items.map((item) => {
      if (item.lineId !== lineId) return item;
      return {
        ...item,
        catalogItem: null,
        itemName: trimmed,
        category: '',
        quality: 'Custom',
        isCustomItem: true,
      };
    }),
  };
}

export function addCustomItemToBasket(
  state: BasketState,
  input: { itemName: string; quantity: number; unitFmv: number; notes?: string }
): BasketState {
  const name = input.itemName.trim();
  if (!name) return state;
  const qty = Math.min(10000, Math.max(1, Number.isFinite(input.quantity) ? Math.trunc(input.quantity) : 1));
  const rawFmv = Number(input.unitFmv);
  const fmv = Number.isFinite(rawFmv) && rawFmv > 0 ? round2(rawFmv) : 0;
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

export interface BulkBasketRowInput {
  id: string;
  selectedItem: CatalogItem | null;
  itemName: string;
  category: string;
  quality: GoodsQuality;
  quantity: number;
  unitFmv: number;
}

export type BulkBasketRowMergePlan =
  | {
      kind: 'update';
      targetLineId: string;
      previousQty: number;
      nextQty: number;
      unclampedNextQty: number;
      restoredFromZero: boolean;
    }
  | {
      kind: 'new';
      previousQty: number;
      nextQty: number;
      unclampedNextQty: number;
      mergedWithEarlierBulkRow: boolean;
    };

function buildBulkMergeKey(
  selectedItem: CatalogItem | null,
  itemName: string,
  unitFmv: number
): string {
  const safeFmv = Number.isFinite(unitFmv) && unitFmv > 0 ? round2(unitFmv) : 0;
  const fmvKey = safeFmv.toFixed(2);
  if (selectedItem) {
    return `cat:${selectedItem.rowIndex}:${fmvKey}`;
  }
  return `custom:${itemName.trim().toLowerCase()}:${fmvKey}`;
}

function indexExistingBasketForMerge(
  existingItems: BasketItem[]
): Map<string, { index: number; item: BasketItem }> {
  const map = new Map<string, { index: number; item: BasketItem }>();
  // Prefer active (>0 qty) lines over 0-qty lines when duplicates exist; otherwise keep first match
  for (let i = 0; i < existingItems.length; i++) {
    const it = existingItems[i];
    const key = buildBulkMergeKey(it.catalogItem, it.itemName, it.unitFmv);
    const prev = map.get(key);
    if (!prev || (prev.item.quantity === 0 && it.quantity > 0)) {
      map.set(key, { index: i, item: it });
    }
  }
  return map;
}

/**
 * Computes a live per-row merge preview for appending pasted bulk rows into an open basket.
 * Matches existing lines on (catalogItem + unitFmv) or (case-insensitive custom itemName + unitFmv),
 * skipping blank-name / non-positive-qty rows identically to `appendBulkRowsToBasket`.
 */
export function previewBulkRowsForBasket(
  existingItems: BasketItem[],
  rows: BulkBasketRowInput[]
): Record<string, BulkBasketRowMergePlan> {
  const existingMap = indexExistingBasketForMerge(existingItems);
  const runningExistingQty = new Map<string, number>();
  const runningNewQty = new Map<string, number>();
  const plan: Record<string, BulkBasketRowMergePlan> = {};

  for (const row of rows) {
    const name = row.itemName.trim();
    const qty = Number.isInteger(row.quantity) && row.quantity > 0 ? row.quantity : 0;
    if (!name || qty <= 0) continue;

    const key = buildBulkMergeKey(row.selectedItem, name, row.unitFmv);
    const existing = existingMap.get(key);
    if (existing) {
      const prevQty = runningExistingQty.get(key) ?? existing.item.quantity;
      const unclampedNextQty = prevQty + qty;
      const nextQty = Math.min(10000, unclampedNextQty);
      runningExistingQty.set(key, unclampedNextQty);
      plan[row.id] = {
        kind: 'update',
        targetLineId: existing.item.lineId,
        previousQty: Math.min(10000, prevQty),
        nextQty,
        unclampedNextQty,
        restoredFromZero: prevQty === 0,
      };
    } else {
      const prevQty = runningNewQty.get(key) ?? 0;
      const unclampedNextQty = prevQty + qty;
      const nextQty = Math.min(10000, unclampedNextQty);
      runningNewQty.set(key, unclampedNextQty);
      plan[row.id] = {
        kind: 'new',
        previousQty: Math.min(10000, prevQty),
        nextQty,
        unclampedNextQty,
        mergedWithEarlierBulkRow: prevQty > 0,
      };
    }
  }

  return plan;
}

/**
 * Merges validated bulk rows into an open basket (new checkout or editing an existing drop-off),
 * updating matching existing lines in place (preserving donationId, notes, and batchId) and
 * rolling up duplicate new rows within the same paste.
 */
export function appendBulkRowsToBasket(
  state: BasketState,
  rows: BulkBasketRowInput[]
): { basket: BasketState; addedLines: number; updatedLines: number } {
  const existingMap = indexExistingBasketForMerge(state.items);
  const nextItems = state.items.map((item) => ({ ...item }));
  const updatedIndices = new Set<number>();
  const addedByKey = new Map<string, number>();
  let addedLines = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const name = row.itemName.trim();
    const qty = Number.isInteger(row.quantity) && row.quantity > 0 ? row.quantity : 0;
    if (!name || qty <= 0) continue;

    const safeFmv = Number.isFinite(row.unitFmv) && row.unitFmv > 0 ? round2(row.unitFmv) : 0;
    const key = buildBulkMergeKey(row.selectedItem, name, safeFmv);
    const existing = existingMap.get(key);

    if (existing) {
      const target = nextItems[existing.index];
      const nextQty = Math.min(10000, target.quantity + qty);
      if (nextQty !== target.quantity) {
        target.quantity = nextQty;
        updatedIndices.add(existing.index);
      }
      continue;
    }

    const existingAddedIdx = addedByKey.get(key);
    if (existingAddedIdx !== undefined) {
      const target = nextItems[existingAddedIdx];
      target.quantity = Math.min(10000, target.quantity + qty);
      continue;
    }

    const resolvedQuality = row.selectedItem
      ? deriveQualityForCatalogFmv(row.selectedItem, safeFmv)
      : 'Custom';
    const lineId = row.selectedItem
      ? `bulk:${row.selectedItem.rowIndex}:${Date.now().toString(36)}:${i}:${Math.random()
          .toString(36)
          .slice(2, 6)}`
      : `bulk:custom:${Date.now().toString(36)}:${i}:${Math.random().toString(36).slice(2, 6)}`;

    const created: BasketItem = {
      lineId,
      catalogItem: row.selectedItem,
      itemName: name,
      category: row.selectedItem ? formatCatalogDisplayCategory(row.selectedItem) : row.category,
      quality: resolvedQuality,
      quantity: Math.min(10000, qty),
      unitFmv: safeFmv,
      isCustomItem: !row.selectedItem,
      notes: '',
    };
    addedByKey.set(key, nextItems.length);
    nextItems.push(created);
    addedLines++;
  }

  return {
    basket: { ...state, items: nextItems },
    addedLines,
    updatedLines: updatedIndices.size,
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

  const inputs: DonationInput[] = activeItems.map((item) => {
    const resolvedQuality = item.catalogItem
      ? deriveQualityForCatalogFmv(item.catalogItem, item.unitFmv)
      : 'Custom';
    return {
      ...(item.donationId ? { donationId: item.donationId } : {}),
      ...(item.expectedUpdatedAt ? { expectedUpdatedAt: item.expectedUpdatedAt } : {}),
      charityId: state.charityId,
      donationDate: state.donationDate,
      type: 'goods',
      itemName: item.itemName.trim(),
      category: item.category,
      quality: resolvedQuality,
      quantity: item.quantity,
      unitFmv: item.unitFmv,
      receiptRef: state.receiptRef,
      notes: item.notes,
      batchId,
      isCustomItem: item.isCustomItem,
    };
  });

  return { inputs, deleteIds, batchId };
}

export function hasBasketConflict(
  state: BasketState,
  nextCharityId: string,
  nextEditingKey: string | null
): boolean {
  const hasItems = state.items.some((i) => i.quantity > 0) || state.editingBatchId !== null;
  if (!hasItems) return false;

  // Opening an existing drop-off for edit when already holding a different basket
  if (nextEditingKey !== null) {
    if (state.editingBatchId === nextEditingKey || state.editingSourceKey === nextEditingKey) {
      return false;
    }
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
