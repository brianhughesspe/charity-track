import { describe, it, expect } from 'vitest';
import type { CatalogItem, CatalogSuggestion } from '../src/shared/types';
import { buildCatalogTree } from '../src/shared/catalogTree';
import {
  buildPromotePayload,
  getSubOptionsAtPath,
  inferDefaultCatalogPlacement,
  NEW_OPTION_SENTINEL,
} from '../src/client/catalogPromote';

const CATALOG: CatalogItem[] = [
  {
    rowIndex: 2, category: 'Clothing', sub1: "Men's", sub2: 'Shirts', sub3: 'Shirts',
    path: ['Clothing', "Men's", 'Shirts'], displayCategory: '', item: "Men's Dress Shirt",
    highValue: 12, mediumValue: 6, high2025: 12, medium2025: 6,
    effectiveHigh: 12, effectiveMedium: 6, active: true, lastUpdated: '2025',
  },
  {
    rowIndex: 3, category: 'Furniture', sub1: 'Office', sub2: 'Desks', sub3: 'Desks',
    path: ['Furniture', 'Office', 'Desks'], displayCategory: '', item: 'Office Desk',
    highValue: 80, mediumValue: 45, high2025: 80, medium2025: 45,
    effectiveHigh: 80, effectiveMedium: 45, active: true, lastUpdated: '2025',
  },
];

function makeSug(overrides: Partial<CatalogSuggestion>): CatalogSuggestion {
  return {
    suggestionId: 's1',
    normalizedName: 'standing desk',
    itemName: 'Standing Desk',
    suggestedCategory: 'General',
    suggestedHigh: 65,
    suggestedMedium: 39,
    timesDonated: 1,
    status: 'pending',
    submittedBy: 'u1',
    createdAt: '',
    ...overrides,
  };
}

describe('catalogPromote helpers', () => {
  it('inferDefaultCatalogPlacement matches existing suggestedCategory or infers from closest catalog token match', () => {
    const inferred = inferDefaultCatalogPlacement(CATALOG, makeSug({ itemName: 'Standing Desk' }));
    expect(inferred.category).toBe('Furniture');
    expect(inferred.sub1).toBe('Office');
    expect(inferred.sub2).toBe('Desks');

    const bySuggested = inferDefaultCatalogPlacement(
      CATALOG,
      makeSug({ itemName: 'Mystery Gadget', suggestedCategory: 'Clothing' })
    );
    expect(bySuggested.category).toBe('Clothing');

    const fallback = inferDefaultCatalogPlacement(
      CATALOG,
      makeSug({ itemName: 'Zzz Unknown Item', suggestedCategory: 'General' })
    );
    expect(fallback.category).toBe(NEW_OPTION_SENTINEL);
    expect(fallback.newCategory).toBe('General');
  });

  it('getSubOptionsAtPath returns sorted child names at each depth', () => {
    const tree = buildCatalogTree(CATALOG);
    expect(getSubOptionsAtPath(tree, [])).toEqual(['Clothing', 'Furniture']);
    expect(getSubOptionsAtPath(tree, ['Furniture'])).toEqual(['Office']);
    expect(getSubOptionsAtPath(tree, ['Furniture', 'Office'])).toEqual(['Desks']);
  });

  it('buildPromotePayload resolves NEW_OPTION_SENTINEL custom inputs, rejects invalid FMV/category, and returns preview path', () => {
    const ok = buildPromotePayload({
      itemName: 'Standing Desk Converter',
      category: 'Furniture',
      newCategory: '',
      sub1: 'Office',
      newSub1: '',
      sub2: NEW_OPTION_SENTINEL,
      newSub2: 'Ergonomics',
      sub3: '',
      newSub3: '',
      highValueStr: '65.00',
      mediumValueStr: '40.50',
    });
    expect(ok.valid).toBe(true);
    if (ok.valid) {
      expect(ok.payload).toEqual({
        itemName: 'Standing Desk Converter',
        category: 'Furniture',
        sub1: 'Office',
        sub2: 'Ergonomics',
        sub3: '',
        highValue: 65,
        mediumValue: 40.5,
      });
      expect(ok.previewPath).toEqual(['Furniture', 'Office', 'Ergonomics']);
    }

    const bad = buildPromotePayload({
      itemName: 'Thing',
      category: NEW_OPTION_SENTINEL,
      newCategory: '   ',
      sub1: '',
      newSub1: '',
      sub2: '',
      newSub2: '',
      sub3: '',
      newSub3: '',
      highValueStr: '0',
      mediumValueStr: '',
    });
    expect(bad.valid).toBe(false);

    // Clears sub2/sub3 when sub1 is empty
    const cleared = buildPromotePayload({
      itemName: 'Desk',
      category: 'Furniture',
      newCategory: '',
      sub1: '',
      newSub1: '',
      sub2: 'Desks',
      newSub2: '',
      sub3: 'Wood',
      newSub3: '',
      highValueStr: '50',
      mediumValueStr: '25',
    });
    expect(cleared.valid).toBe(true);
    if (cleared.valid) {
      expect(cleared.payload.sub2).toBe('');
      expect(cleared.payload.sub3).toBe('');
    }

    // Rejects empty itemName and sub-cent FMV
    expect(
      buildPromotePayload({
        itemName: '   ',
        category: 'Furniture',
        newCategory: '',
        sub1: '',
        newSub1: '',
        sub2: '',
        newSub2: '',
        sub3: '',
        newSub3: '',
        highValueStr: '50',
        mediumValueStr: '25',
      }).valid
    ).toBe(false);
    expect(
      buildPromotePayload({
        itemName: 'Desk',
        category: 'Furniture',
        newCategory: '',
        sub1: '',
        newSub1: '',
        sub2: '',
        newSub2: '',
        sub3: '',
        newSub3: '',
        highValueStr: '0.001',
        mediumValueStr: '25',
      }).valid
    ).toBe(false);
  });

  it('scopes subcategory inference to exactCatMatch and handles NEW_OPTION_SENTINEL in getSubOptionsAtPath', () => {
    const inferred = inferDefaultCatalogPlacement(
      CATALOG,
      makeSug({ itemName: 'Office Desk Shirt', suggestedCategory: 'Clothing', suggestedHigh: 0, suggestedMedium: 0 })
    );
    expect(inferred.category).toBe('Clothing');
    expect(inferred.sub1).toBe("Men's");
    expect(inferred.highValueStr).toBe('');
    expect(inferred.mediumValueStr).toBe('');

    const tree = buildCatalogTree(CATALOG);
    expect(getSubOptionsAtPath(tree, [NEW_OPTION_SENTINEL])).toEqual([]);
  });
});
