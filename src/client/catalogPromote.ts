import type {
  CatalogItem,
  CatalogSuggestion,
  CatalogTreeNode,
  PromoteSuggestionPayload,
} from '../shared/types';
import {
  buildCatalogTree,
  formatCatalogDisplayCategory,
  normalizeCatalogPath,
  searchCatalogItems,
  suggestDisplayCategory,
} from '../shared/catalogTree';
import { round2 } from '../shared/validation';
import { formatCurrencyValue, parseCurrencyDraft } from './currency';

export const NEW_OPTION_SENTINEL = '__NEW__';

export interface CatalogPromoteDraft {
  itemName: string;
  category: string;
  newCategory: string;
  sub1: string;
  newSub1: string;
  sub2: string;
  newSub2: string;
  displayCategory: string;
  displayCategoryTouched: boolean;
  highValueStr: string;
  mediumValueStr: string;
}

export function hasActiveCatalogDuplicate(
  catalog: CatalogItem[],
  displayCategory: string,
  itemName: string
): boolean {
  const dcKey = (displayCategory || '').trim().toLowerCase();
  const itemKey = (itemName || '').trim().toLowerCase();
  if (!dcKey || !itemKey) return false;
  return catalog.some(
    (c) =>
      c.active !== false &&
      formatCatalogDisplayCategory(c).toLowerCase() === dcKey &&
      c.item.trim().toLowerCase() === itemKey
  );
}

export function getSubOptionsAtPath(tree: CatalogTreeNode, path: string[]): string[] {
  let current = tree;
  for (const seg of path) {
    if (!seg || seg === NEW_OPTION_SENTINEL) return [];
    const next = current.children.find((c) => c.name.toLowerCase() === seg.toLowerCase());
    if (!next) return [];
    current = next;
  }
  return current.children.map((c) => c.name);
}

export function inferDefaultCatalogPlacement(
  catalog: CatalogItem[],
  suggestion: CatalogSuggestion
): CatalogPromoteDraft {
  const tree = buildCatalogTree(catalog);
  const topCategories = tree.children.map((c) => c.name);

  let category = '';
  let newCategory = '';
  let sub1 = '';
  let sub2 = '';

  const suggestedCat = (suggestion.suggestedCategory || '').trim();
  const exactCatMatch = topCategories.find(
    (c) => c.toLowerCase() === suggestedCat.toLowerCase()
  );

  const searchPool = exactCatMatch
    ? catalog.filter((c) => c.category.toLowerCase() === exactCatMatch.toLowerCase())
    : catalog;

  // Try closest catalog item by full query or individual tokens (>=3 chars)
  let bestItem: CatalogItem | null = null;
  const fullHits = searchCatalogItems(searchPool, suggestion.itemName, 1);
  if (fullHits.length > 0) {
    bestItem = fullHits[0];
  } else {
    const tokens = suggestion.itemName
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    for (let i = tokens.length - 1; i >= 0; i--) {
      const hits = searchCatalogItems(searchPool, tokens[i], 1);
      if (hits.length > 0) {
        bestItem = hits[0];
        break;
      }
    }
  }

  let inferredDisplayCategory = '';
  if (exactCatMatch) {
    category = exactCatMatch;
    if (bestItem && bestItem.path[0]?.toLowerCase() === exactCatMatch.toLowerCase()) {
      sub1 = bestItem.path[1] ?? '';
      sub2 = bestItem.path[2] ?? '';
      inferredDisplayCategory = bestItem.displayCategory?.trim() || '';
    }
  } else if (bestItem && bestItem.path.length > 0) {
    category = bestItem.path[0] ?? '';
    sub1 = bestItem.path[1] ?? '';
    sub2 = bestItem.path[2] ?? '';
    inferredDisplayCategory = bestItem.displayCategory?.trim() || '';
  } else {
    category = NEW_OPTION_SENTINEL;
    newCategory = suggestedCat || 'General';
  }

  const resolvedCat = category === NEW_OPTION_SENTINEL ? newCategory : category;
  const displayCategory =
    inferredDisplayCategory || suggestDisplayCategory(resolvedCat, sub1, sub2);

  return {
    itemName: suggestion.itemName,
    category,
    newCategory,
    sub1,
    newSub1: '',
    sub2,
    newSub2: '',
    displayCategory,
    displayCategoryTouched: false,
    highValueStr: suggestion.suggestedHigh > 0 ? formatCurrencyValue(suggestion.suggestedHigh) : '',
    mediumValueStr: suggestion.suggestedMedium > 0 ? formatCurrencyValue(suggestion.suggestedMedium) : '',
  };
}

function resolveField(selected: string, customText: string): string {
  return (selected === NEW_OPTION_SENTINEL ? customText : selected).trim();
}

export function buildPromotePayload(
  draft: CatalogPromoteDraft
):
  | { valid: true; payload: PromoteSuggestionPayload; previewPath: string[] }
  | { valid: false; error: string } {
  const itemName = draft.itemName.trim();
  if (!itemName) {
    return { valid: false, error: 'Item name is required.' };
  }
  const category = resolveField(draft.category, draft.newCategory);
  if (!category) {
    return { valid: false, error: 'Choose or enter a Category.' };
  }
  const sub1 = resolveField(draft.sub1, draft.newSub1);
  if (sub1 && sub1.toLowerCase() === category.toLowerCase()) {
    return { valid: false, error: 'Subcategory 1 cannot repeat Category.' };
  }
  const sub2 = sub1 ? resolveField(draft.sub2, draft.newSub2) : '';
  if (sub2 && sub2.toLowerCase() === sub1.toLowerCase()) {
    return { valid: false, error: 'Subcategory 2 cannot repeat Subcategory 1.' };
  }
  const displayCategory = (draft.displayCategory || '').trim();
  if (!displayCategory) {
    return { valid: false, error: 'Display Category is required.' };
  }

  const high = parseCurrencyDraft(draft.highValueStr);
  const medium = parseCurrencyDraft(draft.mediumValueStr);
  if (
    high === null ||
    round2(high) < 0.01 ||
    round2(high) > 100000 ||
    medium === null ||
    round2(medium) < 0.01 ||
    round2(medium) > 100000
  ) {
    return {
      valid: false,
      error: 'High and Medium FMV values must be between $0.01 and $100,000.00.',
    };
  }
  if (round2(high) < round2(medium)) {
    return {
      valid: false,
      error: 'High FMV must be greater than or equal to Medium FMV.',
    };
  }

  const payload: PromoteSuggestionPayload = {
    itemName,
    category,
    sub1,
    sub2,
    displayCategory,
    highValue: round2(high),
    mediumValue: round2(medium),
  };

  return {
    valid: true,
    payload,
    previewPath: normalizeCatalogPath(category, sub1, sub2, ''),
  };
}
