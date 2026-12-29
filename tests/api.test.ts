import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import { signSessionToken } from '../src/shared/authToken';
import {
  formatDateYmd,
  handleAdminListSuggestions,
  handleAdminReloadCatalogCache,
  handleAdminResolveSuggestion,
  handleAppBootstrap,
  handleCharitySave,
  handleDonationDelete,
  handleDonationSave,
  handleDonationSaveBatch,
  handleDonationsGetYear,
  handleReceiptGeneratePdf,
  type ApiDeps,
} from '../src/server/api';
import { ensureSchema, TAB_NAMES } from '../src/server/sheets';
import type { PropertyStore } from '../src/server/config';
import type { CacheLike } from '../src/server/catalog';
import { FakeSpreadsheet } from './sheets.test';

class FakeProps implements PropertyStore {
  map = new Map<string, string>([['SESSION_SECRET', 'test-secret-key-32-chars-minimum']]);
  getProperty(k: string) {
    return this.map.get(k) ?? null;
  }
  setProperty(k: string, v: string) {
    this.map.set(k, v);
  }
}

class FakeCache implements CacheLike {
  map = new Map<string, string>();
  get(k: string) {
    return this.map.get(k) ?? null;
  }
  put(k: string, v: string) {
    this.map.set(k, v);
  }
  remove(k: string) {
    this.map.delete(k);
  }
}

const nodeHmac = (data: string, secret: string) =>
  new Uint8Array(crypto.createHmac('sha256', secret).update(data).digest());

function setupTwoUsers() {
  const ss = new FakeSpreadsheet();
  const props = new FakeProps();
  const cache = new FakeCache();
  ensureSchema(ss, 'brian.hughesspe@gmail.com', '2026-01-01T00:00:00Z');
  const vg = ss.insertSheet(TAB_NAMES.VALUATION_GUIDE);
  vg.appendRow([
    'Category', 'Subcategory 1', 'Subcategory 2', 'Subcategory 3', 'Item',
    'High Value', 'Medium Value', '2025 High', '2025 Medium',
    'Effective High', 'Effective Medium', 'Active', 'Last Updated',
  ]);
  vg.appendRow(['Furniture', 'Living', 'Living', 'Living', 'End Table', 25, 18, 25, 18, 25, 18, true, '2025-merge']);

  const usersSheet = ss.getSheetByName(TAB_NAMES.USERS)!;
  const adminUid = String(usersSheet.rows[1][0]);
  usersSheet.appendRow(['user-b-id', 'other@example.com', 'Other User', 'user', 'active', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z']);

  const nowMs = Date.parse('2026-12-28T16:00:00Z');
  const secret = props.getProperty('SESSION_SECRET')!;
  const adminToken = signSessionToken(
    { uid: adminUid, email: 'brian.hughesspe@gmail.com', name: 'Brian', role: 'admin', tv: 1, exp: nowMs + 86400_000 },
    secret,
    nodeHmac
  );
  const userBToken = signSessionToken(
    { uid: 'user-b-id', email: 'other@example.com', name: 'Other User', role: 'user', tv: 1, exp: nowMs + 86400_000 },
    secret,
    nodeHmac
  );

  const deps: ApiDeps = {
    ss,
    props,
    cache,
    hmac: nodeHmac,
    nowMs: () => nowMs,
    getLock: () => ({ waitLock: () => {}, releaseLock: () => {} }),
    renderPdfBase64: (html) => Buffer.from(html, 'utf8').toString('base64'),
  };

  return { deps, ss, adminToken, userBToken };
}

describe('CharityTrack API handlers', () => {
  it('enforces strict user_id scoping across charities, donations, and deletes', () => {
    const { deps, adminToken, userBToken } = setupTwoUsers();

    const charityA = handleCharitySave(
      adminToken,
      { name: 'Salvation Army', address: '2270 N Clybourn Ave', ein: '13-5562351' },
      deps
    );
    const donationA = handleDonationSave(
      adminToken,
      {
        charityId: charityA.charityId,
        donationDate: '2026-04-05',
        type: 'goods',
        itemName: 'End Table',
        quality: 'High',
        quantity: 2,
        unitFmv: 25,
      },
      deps
    );
    expect(donationA.totalValue).toBe(50);

    // User B sees 0 charities and 0 donations
    const userBData = handleDonationsGetYear(userBToken, 2026, deps);
    expect(userBData.charities).toHaveLength(0);
    expect(userBData.donations).toHaveLength(0);

    // User B cannot save under User A's charity, edit User A's donation, or delete it
    expect(() =>
      handleDonationSave(
        userBToken,
        { charityId: charityA.charityId, donationDate: '2026-04-05', type: 'cash', amount: 100, paymentType: 'Cash' },
        deps
      )
    ).toThrow(/FORBIDDEN/);

    expect(() =>
      handleDonationSave(
        userBToken,
        {
          donationId: donationA.donationId,
          charityId: charityA.charityId,
          donationDate: '2026-04-05',
          type: 'cash',
          amount: 999,
          paymentType: 'Cash',
        },
        deps
      )
    ).toThrow(/FORBIDDEN/);

    expect(() => handleDonationDelete(userBToken, donationA.donationId, deps)).toThrow(/FORBIDDEN/);
  });

  it('recomputes tax_year and total_value on edit and generates scoped PDF', () => {
    const { deps, adminToken } = setupTwoUsers();
    const charity = handleCharitySave(adminToken, { name: 'DAF Giving 360', address: 'San Francisco, CA' }, deps);
    const d = handleDonationSave(
      adminToken,
      { charityId: charity.charityId, donationDate: '2025-12-30', type: 'cash', amount: 150, paymentType: 'Cash' },
      deps
    );
    expect(d.taxYear).toBe(2025);

    const edited = handleDonationSave(
      adminToken,
      {
        donationId: d.donationId,
        charityId: charity.charityId,
        donationDate: '2026-01-05',
        type: 'cash',
        amount: 250,
        paymentType: 'DAF',
      },
      deps
    );
    expect(edited.taxYear).toBe(2026);
    expect(edited.totalValue).toBe(250);

    const y2025 = handleDonationsGetYear(adminToken, 2025, deps);
    const y2026 = handleDonationsGetYear(adminToken, 2026, deps);
    expect(y2025.summary.totalDeductible).toBe(0);
    expect(y2026.summary.totalDeductible).toBe(250);

    const pdf = handleReceiptGeneratePdf(adminToken, 2026, deps);
    expect(pdf.filename).toBe('CharityTrack_2026_Brian.pdf');
    expect(Buffer.from(pdf.base64Pdf, 'base64').toString('utf8')).toContain('DAF Giving 360');
  });

  it('queues custom items into Catalog_Suggestions and promotes to Valuation Guide as admin', () => {
    const { deps, ss, adminToken, userBToken } = setupTwoUsers();
    const charityB = handleCharitySave(userBToken, { name: 'Goodwill' }, deps);

    handleDonationSave(
      userBToken,
      {
        charityId: charityB.charityId,
        donationDate: '2026-06-10',
        type: 'goods',
        itemName: 'Air Fryer',
        category: 'Kitchen',
        quality: 'Custom',
        quantity: 1,
        unitFmv: 35,
        isCustomItem: true,
      },
      deps
    );

    const pending = handleAdminListSuggestions(adminToken, deps);
    expect(pending).toHaveLength(1);
    expect(pending[0].itemName).toBe('Air Fryer');

    handleAdminResolveSuggestion(adminToken, pending[0].suggestionId, 'promote', { highValue: 40, mediumValue: 28 }, deps);
    expect(handleAdminListSuggestions(adminToken, deps)).toHaveLength(0);

    const vg = ss.getSheetByName(TAB_NAMES.VALUATION_GUIDE)!;
    expect(vg.rows[vg.rows.length - 1][4]).toBe('Air Fryer');
    expect(vg.rows[vg.rows.length - 1][9]).toBe(40);
  });

  it('propagates lock timeout without partial write', () => {
    const { deps, adminToken } = setupTwoUsers();
    const busyDeps: ApiDeps = {
      ...deps,
      getLock: () => ({
        waitLock: () => {
          throw new Error('Lock timeout');
        },
        releaseLock: () => {},
      }),
    };
    expect(() => handleCharitySave(adminToken, { name: 'Test Charity' }, busyDeps)).toThrow(/BUSY/);
  });

  it('batches multiple donation creates in one lock/write and rejects stale expectedUpdatedAt conflicts', () => {
    const { deps, adminToken } = setupTwoUsers();
    const charity = handleCharitySave(adminToken, { name: 'Salvation Army' }, deps);

    const batch = handleDonationSaveBatch(
      adminToken,
      [
        {
          charityId: charity.charityId,
          donationDate: '2026-07-01',
          type: 'goods',
          itemName: 'End Table',
          quality: 'High',
          quantity: 1,
          unitFmv: 25,
        },
        {
          charityId: charity.charityId,
          donationDate: '2026-07-01',
          type: 'cash',
          amount: 100,
          paymentType: 'Cash',
        },
      ],
      [],
      deps
    );
    expect(batch.saved).toHaveLength(2);
    expect(batch.saved[0].totalValue).toBe(25);
    expect(batch.saved[1].totalValue).toBe(100);

    // Editing with stale expectedUpdatedAt must throw CONFLICT
    expect(() =>
      handleDonationSave(
        adminToken,
        {
          donationId: batch.saved[1].donationId,
          expectedUpdatedAt: '2020-01-01T00:00:00Z',
          charityId: charity.charityId,
          donationDate: '2026-07-01',
          type: 'cash',
          amount: 200,
          paymentType: 'Cash',
        },
        deps
      )
    ).toThrow(/CONFLICT/);
  });

  it('appBootstrap returns all user years in one call and omits catalog when hash matches', () => {
    const { deps, adminToken, userBToken } = setupTwoUsers();
    const charity = handleCharitySave(adminToken, { name: 'Salvation Army' }, deps);
    handleDonationSave(
      adminToken,
      { charityId: charity.charityId, donationDate: '2025-05-01', type: 'cash', amount: 100, paymentType: 'Cash' },
      deps
    );
    handleDonationSave(
      adminToken,
      { charityId: charity.charityId, donationDate: '2026-05-01', type: 'cash', amount: 200, paymentType: 'Cash' },
      deps
    );

    const first = handleAppBootstrap(adminToken, '', deps);
    expect(first.donations).toHaveLength(2);
    expect(first.availableYears).toEqual(expect.arrayContaining([2026, 2025]));
    expect(first.catalog).toHaveLength(1);
    expect(first.catalogHash).toBeTruthy();

    // Second call with matching hash omits catalog payload
    const second = handleAppBootstrap(adminToken, first.catalogHash, deps);
    expect(second.catalog).toBeUndefined();
    expect(second.donations).toHaveLength(2);

    // User B sees 0 donations
    const userB = handleAppBootstrap(userBToken, '', deps);
    expect(userB.donations).toHaveLength(0);
    expect(userB.charities).toHaveLength(0);
  });

  it('normalizes Google Sheets JS Date objects and GMT strings into clean YYYY-MM-DD', () => {
    expect(formatDateYmd(new Date(2026, 1, 17))).toBe('2026-02-17');
    expect(formatDateYmd('Tue Feb 17 2026 00:00:00 GMT-0600 (Central Standard Time)')).toBe(
      '2026-02-17'
    );
    expect(formatDateYmd('2026-02-17')).toBe('2026-02-17');
    expect(formatDateYmd('2026-02-17T06:00:00.000Z')).toBe('2026-02-17');
  });

  it('persists batchId, reads 18-col legacy rows as empty batchId, and performs atomic update + append + descending deleteIds', () => {
    const { deps, ss, adminToken, userBToken } = setupTwoUsers();
    const charity = handleCharitySave(adminToken, { name: 'Goodwill' }, deps);
    const userBCharity = handleCharitySave(userBToken, { name: 'Other Goodwill' }, deps);
    const userBDon = handleDonationSave(
      userBToken,
      { charityId: userBCharity.charityId, donationDate: '2026-08-01', type: 'cash', amount: 50, paymentType: 'Cash' },
      deps
    );

    // Insert a legacy 18-column row (no Col 19)
    const dSheet = ss.getSheetByName(TAB_NAMES.DONATIONS)!;
    const adminUid = String(ss.getSheetByName(TAB_NAMES.USERS)!.rows[1][0]);
    dSheet.appendRow([
      'legacy-1', adminUid, 2026, charity.charityId, '2026-01-10', 'goods', 'Book', 'Books',
      'High', 1, 3, '', '', 3, '', '', '2026-01-10T00:00:00Z', '2026-01-10T00:00:00Z',
    ]);

    const created = handleDonationSaveBatch(
      adminToken,
      [
        { charityId: charity.charityId, donationDate: '2026-08-10', type: 'goods', itemName: 'Shirt', quality: 'High', quantity: 2, unitFmv: 12, batchId: 'b-trip-1' },
        { charityId: charity.charityId, donationDate: '2026-08-10', type: 'goods', itemName: 'Jeans', quality: 'Medium', quantity: 1, unitFmv: 8, batchId: 'b-trip-1' },
        { charityId: charity.charityId, donationDate: '2026-08-10', type: 'goods', itemName: 'Lamp', quality: 'High', quantity: 1, unitFmv: 16, batchId: 'b-trip-1' },
      ],
      [],
      deps
    );
    expect(created.saved.map((d) => d.batchId)).toEqual(['b-trip-1', 'b-trip-1', 'b-trip-1']);

    // Attempting to delete User B's donation must abort without mutating any row
    expect(() =>
      handleDonationSaveBatch(
        adminToken,
        [
          {
            donationId: created.saved[0].donationId,
            charityId: charity.charityId,
            donationDate: '2026-08-10',
            type: 'goods',
            itemName: 'Shirt',
            quality: 'High',
            quantity: 99,
            unitFmv: 12,
            batchId: 'b-trip-1',
          },
        ],
        [userBDon.donationId],
        deps
      )
    ).toThrow(/FORBIDDEN/);

    // Atomic edit row 0, append row 3, delete rows 1 & 2 (descending order safe)
    const synced = handleDonationSaveBatch(
      adminToken,
      [
        {
          donationId: created.saved[0].donationId,
          expectedUpdatedAt: created.saved[0].updatedAt,
          charityId: charity.charityId,
          donationDate: '2026-08-11',
          type: 'goods',
          itemName: 'Shirt',
          quality: 'High',
          quantity: 4,
          unitFmv: 12,
          batchId: 'b-trip-1',
        },
        {
          charityId: charity.charityId,
          donationDate: '2026-08-11',
          type: 'goods',
          itemName: 'Coat',
          quality: 'High',
          quantity: 1,
          unitFmv: 40,
          batchId: 'b-trip-1',
        },
      ],
      [created.saved[1].donationId, created.saved[2].donationId],
      deps
    );
    expect(synced.saved).toHaveLength(2);
    expect(synced.deletedIds).toEqual([created.saved[1].donationId, created.saved[2].donationId]);

    const year = handleDonationsGetYear(adminToken, 2026, deps);
    const legacy = year.donations.find((d) => d.donationId === 'legacy-1');
    expect(legacy?.batchId).toBe('');
    const tripRows = year.donations.filter((d) => d.batchId === 'b-trip-1');
    expect(tripRows.map((d) => d.itemName).sort()).toEqual(['Coat', 'Shirt']);
    expect(tripRows.find((d) => d.itemName === 'Shirt')?.quantity).toBe(4);
  });

  it('writes category, sub1, sub2, blank sub3, and Col N Display Category when promoting custom suggestions', () => {
    const { deps, ss, adminToken } = setupTwoUsers();
    const charity = handleCharitySave(adminToken, { name: 'Goodwill' }, deps);
    handleDonationSave(
      adminToken,
      {
        charityId: charity.charityId,
        donationDate: '2026-09-01',
        type: 'goods',
        itemName: 'Standing Desk Converter',
        quality: 'Custom',
        quantity: 1,
        unitFmv: 60,
        isCustomItem: true,
      },
      deps
    );
    const pending = handleAdminListSuggestions(adminToken, deps);
    expect(pending).toHaveLength(1);

    handleAdminResolveSuggestion(
      adminToken,
      pending[0].suggestionId,
      'promote',
      {
        category: 'Furniture',
        sub1: 'Office',
        sub2: 'Desks',
        itemName: 'Standing Desk Converter',
        highValue: 65,
        mediumValue: 40,
      },
      deps
    );
    const vg = ss.getSheetByName(TAB_NAMES.VALUATION_GUIDE)!;
    const row = vg.rows[vg.rows.length - 1];
    expect(row.slice(0, 5)).toEqual(['Furniture', 'Office', 'Desks', '', 'Standing Desk Converter']);
    expect(row[9]).toBe(65);
    expect(row[10]).toBe(40);
    expect(row[13]).toBe('Furniture');
    expect(vg.rows[0][13]).toBe('Display Category');
  });

  it('rejects duplicate donationIds, overlap with deleteIds, >50 batch limits, and preserves batchId on undefined', () => {
    const { deps, adminToken } = setupTwoUsers();
    const charity = handleCharitySave(adminToken, { name: 'Goodwill' }, deps);
    const created = handleDonationSaveBatch(
      adminToken,
      [
        {
          charityId: charity.charityId,
          donationDate: '2026-08-10',
          type: 'goods',
          itemName: 'Shirt',
          quality: 'High',
          quantity: 1,
          unitFmv: 12,
          batchId: 'b-keep',
        },
        {
          charityId: charity.charityId,
          donationDate: '2026-08-10',
          type: 'goods',
          itemName: 'Lamp',
          quality: 'High',
          quantity: 1,
          unitFmv: 16,
          batchId: 'b-keep',
        },
      ],
      [],
      deps
    );
    const d0 = created.saved[0];
    const d1 = created.saved[1];

    // Duplicate donationId in same batch rejected
    expect(() =>
      handleDonationSaveBatch(
        adminToken,
        [
          { donationId: d0.donationId, charityId: charity.charityId, donationDate: '2026-08-10', type: 'goods', itemName: 'Shirt', quality: 'High', quantity: 2, unitFmv: 12 },
          { donationId: d0.donationId, charityId: charity.charityId, donationDate: '2026-08-10', type: 'goods', itemName: 'Shirt', quality: 'High', quantity: 3, unitFmv: 12 },
        ],
        [],
        deps
      )
    ).toThrow(/Duplicate donationId/);

    // Overlap between inputs and deleteIds rejected
    expect(() =>
      handleDonationSaveBatch(
        adminToken,
        [
          { donationId: d0.donationId, charityId: charity.charityId, donationDate: '2026-08-10', type: 'goods', itemName: 'Shirt', quality: 'High', quantity: 2, unitFmv: 12 },
        ],
        [d0.donationId],
        deps
      )
    ).toThrow(/updated and deleted/);

    // >50 inputs or >50 deleteIds rejected
    const fiftyOneInputs = Array.from({ length: 51 }, (_, i) => ({
      charityId: charity.charityId,
      donationDate: '2026-08-10',
      type: 'cash' as const,
      amount: i + 1,
      paymentType: 'Cash' as const,
    }));
    expect(() => handleDonationSaveBatch(adminToken, fiftyOneInputs, [], deps)).toThrow(/50/);
    expect(() =>
      handleDonationSaveBatch(
        adminToken,
        [],
        Array.from({ length: 51 }, (_, i) => `id-${i}`),
        deps
      )
    ).toThrow(/50/);

    // Unknown deleteId rejected
    expect(() => handleDonationSaveBatch(adminToken, [], ['nonexistent-id'], deps)).toThrow(/NOT_FOUND/);

    // CONFLICT in inputs aborts before deleteIds executes
    expect(() =>
      handleDonationSaveBatch(
        adminToken,
        [
          {
            donationId: d0.donationId,
            expectedUpdatedAt: '2020-01-01T00:00:00Z',
            charityId: charity.charityId,
            donationDate: '2026-08-10',
            type: 'goods',
            itemName: 'Shirt',
            quality: 'High',
            quantity: 2,
            unitFmv: 12,
          },
        ],
        [d1.donationId],
        deps
      )
    ).toThrow(/CONFLICT/);
    expect(handleDonationsGetYear(adminToken, 2026, deps).donations).toHaveLength(2);

    // Updating a row with batchId omitted (undefined) preserves existing batchId
    const updated = handleDonationSaveBatch(
      adminToken,
      [
        {
          donationId: d0.donationId,
          charityId: charity.charityId,
          donationDate: '2026-08-10',
          type: 'goods',
          itemName: 'Shirt',
          quality: 'High',
          quantity: 5,
          unitFmv: 12,
        },
      ],
      [],
      deps
    );
    expect(updated.saved[0].batchId).toBe('b-keep');
  });

  it('rejects whitespace-only category/itemName and sub-cent FMVs in handleAdminResolveSuggestion', () => {
    const { deps, adminToken } = setupTwoUsers();
    const charity = handleCharitySave(adminToken, { name: 'Goodwill' }, deps);
    handleDonationSave(
      adminToken,
      {
        charityId: charity.charityId,
        donationDate: '2026-09-01',
        type: 'goods',
        itemName: 'Toaster Oven',
        quality: 'Custom',
        quantity: 1,
        unitFmv: 20,
        isCustomItem: true,
      },
      deps
    );
    const pending = handleAdminListSuggestions(adminToken, deps);
    expect(pending).toHaveLength(1);

    expect(() =>
      handleAdminResolveSuggestion(
        adminToken,
        pending[0].suggestionId,
        'promote',
        { category: '   ', itemName: 'Toaster Oven', highValue: 20, mediumValue: 12 },
        deps
      )
    ).toThrow(/category/i);

    expect(() =>
      handleAdminResolveSuggestion(
        adminToken,
        pending[0].suggestionId,
        'promote',
        { category: 'Kitchen', itemName: '   ', highValue: 20, mediumValue: 12 },
        deps
      )
    ).toThrow(/item name/i);

    expect(() =>
      handleAdminResolveSuggestion(
        adminToken,
        pending[0].suggestionId,
        'promote',
        { category: 'Kitchen', itemName: 'Toaster Oven', highValue: 0.001, mediumValue: 12 },
        deps
      )
    ).toThrow(/0\.01/);

    expect(() =>
      handleAdminResolveSuggestion(
        adminToken,
        pending[0].suggestionId,
        'promote',
        {
          category: 'Kitchen',
          displayCategory: '   ',
          itemName: 'Toaster Oven',
          highValue: 20,
          mediumValue: 12,
        },
        deps
      )
    ).toThrow(/display category/i);

    expect(() =>
      handleAdminResolveSuggestion(
        adminToken,
        pending[0].suggestionId,
        'promote',
        {
          category: 'Kitchen',
          sub1: 'Kitchen',
          itemName: 'Toaster Oven',
          highValue: 20,
          mediumValue: 12,
        },
        deps
      )
    ).toThrow(/repeat category/i);

    expect(() =>
      handleAdminResolveSuggestion(
        adminToken,
        pending[0].suggestionId,
        'promote',
        {
          category: 'Kitchen',
          itemName: 'Toaster Oven',
          highValue: 10,
          mediumValue: 20,
        },
        deps
      )
    ).toThrow(/greater than or equal/i);
  });

  it('appBootstrap v2 catalogHash invalidates on item rename or Display Category change and adminReloadCatalogCache refreshes', () => {
    const { deps, ss, adminToken, userBToken } = setupTwoUsers();
    const first = handleAppBootstrap(adminToken, '', deps);
    expect(first.catalogHash.startsWith('v2:')).toBe(true);
    expect(first.catalog).toHaveLength(1);

    // Non-admin cannot call adminReloadCatalogCache
    expect(() => handleAdminReloadCatalogCache(userBToken, deps)).toThrow(/FORBIDDEN/);

    // Edit item name and Col N Display Category directly on the sheet (same rowCount, prices, lastUpdated)
    const vg = ss.getSheetByName(TAB_NAMES.VALUATION_GUIDE)!;
    vg.rows[0][13] = 'Display Category';
    vg.rows[1][4] = 'Side End Table';
    vg.rows[1][13] = 'Furniture & Decor';

    // Admin reloads cache explicitly
    const reloaded = handleAdminReloadCatalogCache(adminToken, deps);
    expect(reloaded.activeCount).toBe(1);
    expect(reloaded.totalCount).toBe(1);
    expect(reloaded.catalogHash).not.toBe(first.catalogHash);

    // Bootstrap with old hash now returns the fresh catalog with updated name & displayCategory
    const second = handleAppBootstrap(adminToken, first.catalogHash, deps);
    expect(second.catalogHash).toBe(reloaded.catalogHash);
    expect(second.catalog).toHaveLength(1);
    expect(second.catalog![0].item).toBe('Side End Table');
    expect(second.catalog![0].displayCategory).toBe('Furniture & Decor');
  });
});
