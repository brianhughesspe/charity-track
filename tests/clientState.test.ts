import { describe, it, expect } from 'vitest';
import {
  computeClientSummary,
  createInitialDonationForm,
  findTreeNodeByPath,
  isHttpUrl,
  launchOAuthFlow,
  mergeAndPruneDonations,
  resetForSaveAndAddAnother,
  sortCharitiesAlpha,
} from '../src/client/state';
import { buildCatalogTree } from '../src/shared/catalogTree';
import type { CatalogItem, CharityRecord, DonationRecord } from '../src/shared/types';

describe('client state helpers', () => {
  it('recomputes KPI totals accurately on add/edit/delete', () => {
    const donations: DonationRecord[] = [
      {
        donationId: 'd1', userId: 'u1', taxYear: 2026, charityId: 'c1',
        donationDate: '2026-02-17', type: 'cash', itemName: '', category: '',
        quality: '', quantity: null, unitFmv: null, paymentType: 'Cash',
        receiptRef: 'r.pdf', totalValue: 150, notes: '', sourceKey: '',
        createdAt: '', updatedAt: '',
      },
      {
        donationId: 'd2', userId: 'u1', taxYear: 2026, charityId: 'c2',
        donationDate: '2026-04-05', type: 'goods', itemName: 'End Table', category: 'Furniture',
        quality: 'High', quantity: 2, unitFmv: 25, paymentType: '',
        receiptRef: '', totalValue: 50, notes: '', sourceKey: '',
        createdAt: '', updatedAt: '',
      },
    ];
    const summary = computeClientSummary(donations);
    expect(summary).toEqual({
      totalDeductible: 200,
      goodsTotal: 50,
      goodsItemCount: 2,
      goodsEntryCount: 1,
      cashTotal: 150,
      cashEntryCount: 1,
    });
  });

  it('save and add another preserves charity, date, and type while clearing item/amount', () => {
    const form = {
      ...createInitialDonationForm('charity-salvation', '2026-05-21'),
      itemName: 'End Table',
      unitFmv: '25',
      quantity: '3',
      notes: 'Good condition',
    };
    const next = resetForSaveAndAddAnother(form);
    expect(next.charityId).toBe('charity-salvation');
    expect(next.donationDate).toBe('2026-05-21');
    expect(next.type).toBe('goods');
    expect(next.itemName).toBe('');
    expect(next.unitFmv).toBe('');
    expect(next.quantity).toBe('1');
    expect(next.notes).toBe('');
  });

  it('falls back to top-level redirect when OAuth popup is blocked', () => {
    let redirectedTo = '';
    const mode = launchOAuthFlow(
      'https://accounts.google.com/o/oauth2/v2/auth?test=1',
      () => null,
      (u) => {
        redirectedTo = u;
      }
    );
    expect(mode).toBe('redirect');
    expect(redirectedTo).toContain('accounts.google.com');
  });

  it('navigates Explorer tree by breadcrumb path and detects receipt URLs', () => {
    const items: CatalogItem[] = [
      {
        rowIndex: 2, category: 'Furniture', sub1: 'Living Room', sub2: 'Living Room', sub3: 'Tables',
        path: ['Furniture', 'Living Room', 'Tables'], displayCategory: '', item: 'End Table',
        highValue: 25, mediumValue: 18, high2025: 30, medium2025: 20,
        effectiveHigh: 30, effectiveMedium: 20, active: true, lastUpdated: '2025-merge',
      },
    ];
    const tree = buildCatalogTree(items);
    const node = findTreeNodeByPath(tree, ['Furniture', 'Living Room', 'Tables']);
    expect(node.items).toHaveLength(1);
    expect(node.items[0].item).toBe('End Table');
    expect(isHttpUrl('https://drive.google.com/file/d/abc')).toBe(true);
    expect(isHttpUrl('20260217_DAFGiving360.pdf')).toBe(false);
  });

  it('sorts charities alphabetically case-insensitively without mutating input', () => {
    const raw: CharityRecord[] = [
      { charityId: '3', userId: 'u1', name: 'Salvation Army', address: '', ein: '', defaultType: 'goods', archived: false, createdAt: '' },
      { charityId: '1', userId: 'u1', name: 'american Red Cross', address: '', ein: '', defaultType: 'cash', archived: false, createdAt: '' },
      { charityId: '2', userId: 'u1', name: 'Goodwill', address: '', ein: '', defaultType: 'both', archived: false, createdAt: '' },
    ];
    const sorted = sortCharitiesAlpha(raw);
    expect(sorted.map((c) => c.name)).toEqual(['american Red Cross', 'Goodwill', 'Salvation Army']);
    expect(raw.map((c) => c.name)).toEqual(['Salvation Army', 'american Red Cross', 'Goodwill']);
  });

  it('mergeAndPruneDonations replaces updated IDs in place, adds new rows, removes deletedIds, and sorts newest first', () => {
    const existing: DonationRecord[] = [
      {
        donationId: 'd1', userId: 'u1', taxYear: 2026, charityId: 'c1',
        donationDate: '2026-02-10', type: 'goods', itemName: 'Old Shirt', category: 'Clothing',
        quality: 'High', quantity: 1, unitFmv: 12, paymentType: '',
        receiptRef: '', totalValue: 12, notes: '', sourceKey: '', batchId: 'b1',
        createdAt: '', updatedAt: 't1',
      },
      {
        donationId: 'd2', userId: 'u1', taxYear: 2026, charityId: 'c1',
        donationDate: '2026-02-10', type: 'goods', itemName: 'Deleted Lamp', category: 'Home',
        quality: 'High', quantity: 1, unitFmv: 16, paymentType: '',
        receiptRef: '', totalValue: 16, notes: '', sourceKey: '', batchId: 'b1',
        createdAt: '', updatedAt: 't1',
      },
    ];
    const saved: DonationRecord[] = [
      { ...existing[0], itemName: 'Updated Shirt', quantity: 3, totalValue: 36, updatedAt: 't2' },
      { ...existing[0], donationId: 'd3', donationDate: '2026-03-01', itemName: 'New Coat', totalValue: 40, updatedAt: 't2' },
    ];
    const merged = mergeAndPruneDonations(existing, saved, ['d2']);
    expect(merged.map((d) => d.donationId)).toEqual(['d3', 'd1']);
    expect(merged[1].itemName).toBe('Updated Shirt');
    expect(merged[1].totalValue).toBe(36);
  });
});
