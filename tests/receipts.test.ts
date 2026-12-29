import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import {
  extractDriveFileIdFromUrl,
  formatDriveReceiptRef,
  formatReceiptRefs,
  MAX_RECEIPTS_PER_DONATION,
  parseReceiptRef,
  parseReceiptRefs,
  toDriveEmbedUrl,
} from '../src/shared/receiptRef';
import {
  uploadReceiptToDrive,
  downloadReceiptFromDrive,
  type DriveFileLike,
  type DriveFolderLike,
  type DriveServiceLike,
} from '../src/server/receipts';
import { signSessionToken } from '../src/shared/authToken';
import {
  handleCharitySave,
  handleDonationDelete,
  handleDonationSave,
  handleDonationSaveBatch,
  handleReceiptGetFile,
  handleReceiptUpload,
  type ApiDeps,
} from '../src/server/api';
import { ensureSchema, TAB_NAMES } from '../src/server/sheets';
import type { PropertyStore } from '../src/server/config';
import type { CacheLike } from '../src/server/catalog';
import { FakeSpreadsheet } from './sheets.test';

function makeIter<T>(items: T[]) {
  let i = 0;
  return {
    hasNext: () => i < items.length,
    next: () => items[i++],
  };
}

class FakeDrive implements DriveServiceLike {
  files = new Map<
    string,
    { name: string; mime: string; bytes: number[]; trashed: boolean; parentFolder?: DriveFolderLike }
  >();
  nextId = 1;

  private makeFolder(name: string, parent?: DriveFolderLike): DriveFolderLike {
    const children = new Map<string, DriveFolderLike>();
    const folder: DriveFolderLike = {
      getName: () => name,
      getParents: () => makeIter(parent ? [parent] : []),
      getFoldersByName: (childName: string) => {
        const hit = children.get(childName);
        return makeIter(hit ? [hit] : []);
      },
      createFolder: (childName: string) => {
        const created = this.makeFolder(childName, folder);
        children.set(childName, created);
        return created;
      },
      createFile: (blob: unknown) => {
        const b = blob as { bytes: number[]; mime: string; name: string };
        const id = `file-${this.nextId++}`;
        this.files.set(id, {
          name: b.name,
          mime: b.mime,
          bytes: b.bytes,
          trashed: false,
          parentFolder: folder,
        });
        return this.getFileById(id);
      },
    };
    return folder;
  }

  private roots = new Map<string, DriveFolderLike>();

  getRootFoldersByName(name: string) {
    const hit = this.roots.get(name);
    return makeIter(hit ? [hit] : []);
  }
  createRootFolder(name: string) {
    const f = this.makeFolder(name);
    this.roots.set(name, f);
    return f;
  }
  getFileById(id: string): DriveFileLike {
    const entry = this.files.get(id);
    if (!entry) throw new Error('File not found');
    return {
      getId: () => id,
      getName: () => entry.name,
      getMimeType: () => entry.mime,
      getParents: () => makeIter(entry.parentFolder ? [entry.parentFolder] : []),
      getBlob: () => ({ getBytes: () => entry.bytes, getContentType: () => entry.mime }),
      setTrashed: (t: boolean) => {
        entry.trashed = t;
      },
    };
  }
  decodeBase64ToBlob(base64Data: string, mimeType: string, filename: string) {
    const buf = Buffer.from(base64Data, 'base64');
    return {
      blob: { bytes: Array.from(buf), mime: mimeType, name: filename },
      byteLength: buf.length,
    };
  }
  encodeBytesToBase64(bytes: number[]) {
    return Buffer.from(bytes).toString('base64');
  }
}

describe('receiptRef helpers', () => {
  it('formats and parses drive refs, anchored Drive URLs, and plain text', () => {
    const ref = formatDriveReceiptRef('abc123', 'salvation_army.pdf');
    expect(ref).toBe('drive:abc123|salvation_army.pdf');
    expect(parseReceiptRef(ref)).toEqual({
      kind: 'drive',
      raw: ref,
      fileId: 'abc123',
      label: 'salvation_army.pdf',
    });
    expect(parseReceiptRef('https://drive.google.com/file/d/xyz987/view').kind).toBe('url');
    expect(toDriveEmbedUrl('https://drive.google.com/file/d/xyz987/view')).toBe(
      'https://drive.google.com/file/d/xyz987/preview'
    );
    expect(
      extractDriveFileIdFromUrl('https://drive.google.com/open?usp=sharing&id=abc_987')
    ).toBe('abc_987');
    expect(
      extractDriveFileIdFromUrl('https://evil.example/?x=drive.google.com/file/d/xyz987/view')
    ).toBeNull();
    expect(
      extractDriveFileIdFromUrl('https://evil.drive.google.com/file/d/xyz987/view')
    ).toBeNull();
    expect(parseReceiptRef('20260217_DAFGiving360.pdf').kind).toBe('text');
  });

  it('parseReceiptRefs splits newline-delimited refs, trims blanks, deduplicates, and keeps single-ref compatibility', () => {
    const r1 = formatDriveReceiptRef('id1', 'page1.jpg');
    const r2 = formatDriveReceiptRef('id2', 'page2.jpg');
    expect(parseReceiptRefs('')).toEqual([]);
    expect(parseReceiptRefs(r1)).toEqual([
      { kind: 'drive', raw: r1, fileId: 'id1', label: 'page1.jpg' },
    ]);
    expect(parseReceiptRefs(`  ${r1}\r\n\n${r2}\n${r1}  `)).toEqual([
      { kind: 'drive', raw: r1, fileId: 'id1', label: 'page1.jpg' },
      { kind: 'drive', raw: r2, fileId: 'id2', label: 'page2.jpg' },
    ]);
    // parseReceiptRef returns first non-empty ref for multi-line input
    expect(parseReceiptRef(`\n${r1}\n${r2}`)).toEqual({
      kind: 'drive',
      raw: r1,
      fileId: 'id1',
      label: 'page1.jpg',
    });
  });

  it('formatReceiptRefs trims, deduplicates, and caps at MAX_RECEIPTS_PER_DONATION (10)', () => {
    expect(MAX_RECEIPTS_PER_DONATION).toBe(10);
    const many = Array.from({ length: 14 }, (_, i) => `receipt_${i + 1}.pdf`);
    const formatted = formatReceiptRefs(['', '  receipt_1.pdf  ', ...many]);
    const lines = formatted.split('\n');
    expect(lines).toHaveLength(10);
    expect(lines[0]).toBe('receipt_1.pdf');
    expect(lines[9]).toBe('receipt_10.pdf');
  });
});

describe('Drive receipt upload, scoping, and cleanup', () => {
  it('rejects unsupported MIME types and oversized files (>5MB)', () => {
    const drive = new FakeDrive();
    expect(() =>
      uploadReceiptToDrive(
        'u1',
        { filename: 'bad.exe', mimeType: 'application/x-msdownload', base64Data: 'AAAA' },
        drive
      )
    ).toThrow(/Unsupported receipt file type/);

    const hugeBase64 = Buffer.alloc(5 * 1024 * 1024 + 100).toString('base64');
    expect(() =>
      uploadReceiptToDrive(
        'u1',
        { filename: 'huge.pdf', mimeType: 'application/pdf', base64Data: hugeBase64 },
        drive
      )
    ).toThrow(/5 MB/);
  });

  it('enforces multi-user isolation on drive refs, Drive URLs, and trashing', () => {
    const ss = new FakeSpreadsheet();
    const drive = new FakeDrive();
    const props: PropertyStore = {
      getProperty: (k) => (k === 'SESSION_SECRET' ? 'test-secret-32-chars-minimum-1234' : null),
      setProperty: () => {},
    };
    const cache: CacheLike = { get: () => null, put: () => {}, remove: () => {} };
    ensureSchema(ss, 'brian.hughesspe@gmail.com', '2026-01-01T00:00:00Z');
    const users = ss.getSheetByName(TAB_NAMES.USERS)!;
    const adminUid = String(users.rows[1][0]);
    users.appendRow(['user-b', 'other@example.com', 'Other', 'user', 'active', 1, '', '']);

    const hmac = (data: string, secret: string) =>
      new Uint8Array(crypto.createHmac('sha256', secret).update(data).digest());
    const nowMs = Date.parse('2026-12-28T17:00:00Z');
    const adminToken = signSessionToken(
      { uid: adminUid, email: 'brian.hughesspe@gmail.com', name: 'Brian', role: 'admin', tv: 1, exp: nowMs + 86400_000 },
      'test-secret-32-chars-minimum-1234',
      hmac
    );
    const userBToken = signSessionToken(
      { uid: 'user-b', email: 'other@example.com', name: 'Other', role: 'user', tv: 1, exp: nowMs + 86400_000 },
      'test-secret-32-chars-minimum-1234',
      hmac
    );
    const deps: ApiDeps = {
      ss,
      props,
      cache,
      hmac,
      drive,
      nowMs: () => nowMs,
      getLock: () => ({ waitLock: () => {}, releaseLock: () => {} }),
    };

    const charity = handleCharitySave(adminToken, { name: 'Salvation Army' }, deps);
    const userBCharity = handleCharitySave(userBToken, { name: 'Goodwill' }, deps);
    const uploaded = handleReceiptUpload(
      adminToken,
      {
        filename: 'dropoff_slip.jpg',
        mimeType: 'image/jpeg',
        base64Data: Buffer.from('fake-jpeg-bytes').toString('base64'),
      },
      deps
    );

    const goods = handleDonationSave(
      adminToken,
      {
        charityId: charity.charityId,
        donationDate: '2026-06-01',
        type: 'goods',
        itemName: 'End Table',
        quality: 'High',
        quantity: 1,
        unitFmv: 25,
        receiptRef: uploaded.receiptRef,
      },
      deps
    );
    expect(goods.receiptRef).toBe(uploaded.receiptRef);

    // Owner can view/download their own uploaded receipt
    const downloaded = handleReceiptGetFile(adminToken, goods.donationId, 0, deps);
    expect(downloaded.filename).toBe('dropoff_slip.jpg');
    expect(downloaded.mimeType).toBe('image/jpeg');
    expect(Buffer.from(downloaded.base64Data, 'base64').toString('utf8')).toBe('fake-jpeg-bytes');

    // User B is blocked from viewing Admin's donation receipt
    expect(() => handleReceiptGetFile(userBToken, goods.donationId, 0, deps)).toThrow(/FORBIDDEN/);

    // User B forging Admin's drive:<fileId> on their own donation is STILL blocked by folder ownership check
    const forgedDriveDonation = handleDonationSave(
      userBToken,
      {
        charityId: userBCharity.charityId,
        donationDate: '2026-06-02',
        type: 'cash',
        paymentType: 'Cash',
        amount: 10,
        receiptRef: uploaded.receiptRef,
      },
      deps
    );
    expect(() => handleReceiptGetFile(userBToken, forgedDriveDonation.donationId, 0, deps)).toThrow(
      /FORBIDDEN/
    );

    // Deleting User B's forged donation must NOT trash Admin's Drive file
    handleDonationDelete(userBToken, forgedDriveDonation.donationId, deps);
    expect(drive.files.get(uploaded.fileId)?.trashed).toBe(false);

    // Pre-existing personal Drive file in owner's Drive
    drive.files.set('1PersonalTaxReturnId', {
      name: '2026_charity_receipt.pdf',
      mime: 'application/pdf',
      bytes: Array.from(Buffer.from('%PDF-1.7-test')),
      trashed: false,
    });
    const driveUrl = 'https://drive.google.com/file/d/1PersonalTaxReturnId/view?usp=sharing';

    // Non-admin user pasting owner's Drive URL is blocked from server-side streaming
    const userBUrlDonation = handleDonationSave(
      userBToken,
      {
        charityId: userBCharity.charityId,
        donationDate: '2026-06-03',
        type: 'cash',
        paymentType: 'Cash',
        amount: 20,
        receiptRef: driveUrl,
      },
      deps
    );
    expect(() => handleReceiptGetFile(userBToken, userBUrlDonation.donationId, 0, deps)).toThrow(
      /FORBIDDEN/
    );

    // Admin/owner CAN stream their own linked Drive URL
    const adminUrlDonation = handleDonationSave(
      adminToken,
      {
        charityId: charity.charityId,
        donationDate: '2026-06-03',
        type: 'cash',
        paymentType: 'Cash',
        amount: 50,
        receiptRef: driveUrl,
      },
      deps
    );
    const streamed = handleReceiptGetFile(adminToken, adminUrlDonation.donationId, 0, deps);
    expect(streamed.filename).toBe('2026_charity_receipt.pdf');
    expect(streamed.mimeType).toBe('application/pdf');
    expect(Buffer.from(streamed.base64Data, 'base64').toString('utf8')).toBe('%PDF-1.7-test');

    // Deleting Admin's own donation trashes Admin's uploaded Drive file
    handleDonationDelete(adminToken, goods.donationId, deps);
    expect(drive.files.get(uploaded.fileId)?.trashed).toBe(true);
    expect(() =>
      downloadReceiptFromDrive('plain.pdf', { userId: adminUid, role: 'admin' }, drive)
    ).toThrow(/NOT_FOUND/);
  });

  it('streams indexed multi-receipts and refcount-guards shared Drive receipts across delete, save, and batch save', () => {
    const ss = new FakeSpreadsheet();
    const drive = new FakeDrive();
    const props: PropertyStore = {
      getProperty: (k) => (k === 'SESSION_SECRET' ? 'test-secret-32-chars-minimum-1234' : null),
      setProperty: () => {},
    };
    const cache: CacheLike = { get: () => null, put: () => {}, remove: () => {} };
    ensureSchema(ss, 'brian.hughesspe@gmail.com', '2026-01-01T00:00:00Z');
    const adminUid = String(ss.getSheetByName(TAB_NAMES.USERS)!.rows[1][0]);
    const hmac = (data: string, secret: string) =>
      new Uint8Array(crypto.createHmac('sha256', secret).update(data).digest());
    const nowMs = Date.parse('2026-12-28T17:00:00Z');
    const adminToken = signSessionToken(
      { uid: adminUid, email: 'brian.hughesspe@gmail.com', name: 'Brian', role: 'admin', tv: 1, exp: nowMs + 86400_000 },
      'test-secret-32-chars-minimum-1234',
      hmac
    );
    const deps: ApiDeps = {
      ss, props, cache, hmac, drive,
      nowMs: () => nowMs,
      getLock: () => ({ waitLock: () => {}, releaseLock: () => {} }),
    };

    const charity = handleCharitySave(adminToken, { name: 'Goodwill' }, deps);
    const r1 = handleReceiptUpload(
      adminToken,
      { filename: 'slip_p1.jpg', mimeType: 'image/jpeg', base64Data: Buffer.from('page1').toString('base64') },
      deps
    );
    const r2 = handleReceiptUpload(
      adminToken,
      { filename: 'slip_p2.jpg', mimeType: 'image/jpeg', base64Data: Buffer.from('page2').toString('base64') },
      deps
    );
    const combinedRef = `${r1.receiptRef}\n${r2.receiptRef}`;

    const batch = handleDonationSaveBatch(
      adminToken,
      [
        { charityId: charity.charityId, donationDate: '2026-06-10', type: 'goods', itemName: 'Shirt', quality: 'High', quantity: 2, unitFmv: 12, receiptRef: combinedRef, batchId: 'b1' },
        { charityId: charity.charityId, donationDate: '2026-06-10', type: 'goods', itemName: 'Table', quality: 'Medium', quantity: 1, unitFmv: 25, receiptRef: combinedRef, batchId: 'b1' },
      ],
      [],
      deps
    );

    // Indexed streaming works for both receipts and rejects out-of-range index
    const first = handleReceiptGetFile(adminToken, batch.saved[0].donationId, 0, deps);
    const second = handleReceiptGetFile(adminToken, batch.saved[0].donationId, 1, deps);
    expect(first.filename).toBe('slip_p1.jpg');
    expect(second.filename).toBe('slip_p2.jpg');
    expect(() => handleReceiptGetFile(adminToken, batch.saved[0].donationId, 2, deps)).toThrow(/NOT_FOUND/);

    // Deleting 1 of 2 sibling rows must NOT trash either shared receipt
    handleDonationDelete(adminToken, batch.saved[0].donationId, deps);
    expect(drive.files.get(r1.fileId)?.trashed).toBe(false);
    expect(drive.files.get(r2.fileId)?.trashed).toBe(false);

    // Removing ONLY r2 from the remaining row via batch save trashes r2 but keeps r1
    handleDonationSaveBatch(
      adminToken,
      [
        {
          donationId: batch.saved[1].donationId,
          charityId: charity.charityId,
          donationDate: '2026-06-10',
          type: 'goods',
          itemName: 'Table',
          quality: 'Medium',
          quantity: 1,
          unitFmv: 25,
          receiptRef: r1.receiptRef,
          batchId: 'b1',
        },
      ],
      [],
      deps
    );
    expect(drive.files.get(r1.fileId)?.trashed).toBe(false);
    expect(drive.files.get(r2.fileId)?.trashed).toBe(true);

    // Deleting the last remaining row via batch deleteIds trashes r1
    handleDonationSaveBatch(adminToken, [], [batch.saved[1].donationId], deps);
    expect(drive.files.get(r1.fileId)?.trashed).toBe(true);
  });

  it('rejects negative/float/NaN receiptIndex, empty receiptRef, and preserves receipts moved to another row in the same batch or shared across cash & goods', () => {
    const ss = new FakeSpreadsheet();
    const drive = new FakeDrive();
    const props: PropertyStore = {
      getProperty: (k) => (k === 'SESSION_SECRET' ? 'test-secret-32-chars-minimum-1234' : null),
      setProperty: () => {},
    };
    const cache: CacheLike = { get: () => null, put: () => {}, remove: () => {} };
    ensureSchema(ss, 'brian.hughesspe@gmail.com', '2026-01-01T00:00:00Z');
    const adminUid = String(ss.getSheetByName(TAB_NAMES.USERS)!.rows[1][0]);
    const hmac = (data: string, secret: string) =>
      new Uint8Array(crypto.createHmac('sha256', secret).update(data).digest());
    const nowMs = Date.parse('2026-12-28T17:00:00Z');
    const adminToken = signSessionToken(
      { uid: adminUid, email: 'brian.hughesspe@gmail.com', name: 'Brian', role: 'admin', tv: 1, exp: nowMs + 86400_000 },
      'test-secret-32-chars-minimum-1234',
      hmac
    );
    const deps: ApiDeps = {
      ss, props, cache, hmac, drive,
      nowMs: () => nowMs,
      getLock: () => ({ waitLock: () => {}, releaseLock: () => {} }),
    };

    const charity = handleCharitySave(adminToken, { name: 'Goodwill' }, deps);
    const r1 = handleReceiptUpload(
      adminToken,
      { filename: 'shared.pdf', mimeType: 'application/pdf', base64Data: Buffer.from('%PDF').toString('base64') },
      deps
    );
    const noRec = handleDonationSave(
      adminToken,
      { charityId: charity.charityId, donationDate: '2026-06-10', type: 'cash', amount: 10, paymentType: 'Cash' },
      deps
    );
    expect(() => handleReceiptGetFile(adminToken, noRec.donationId, 0, deps)).toThrow(/NOT_FOUND/);

    const goodsA = handleDonationSave(
      adminToken,
      { charityId: charity.charityId, donationDate: '2026-06-10', type: 'goods', itemName: 'Shirt', quality: 'High', quantity: 1, unitFmv: 12, receiptRef: r1.receiptRef, batchId: 'b1' },
      deps
    );
    expect(() => handleReceiptGetFile(adminToken, goodsA.donationId, -1, deps)).toThrow(/NOT_FOUND/);
    expect(() => handleReceiptGetFile(adminToken, goodsA.donationId, 1.5, deps)).toThrow(/NOT_FOUND/);
    expect(() => handleReceiptGetFile(adminToken, goodsA.donationId, Number.NaN, deps)).toThrow(/NOT_FOUND/);

    // Same batch deletes goodsA AND creates goodsB referencing r1 -> r1 must NOT be trashed
    const swapped = handleDonationSaveBatch(
      adminToken,
      [{ charityId: charity.charityId, donationDate: '2026-06-10', type: 'goods', itemName: 'Coat', quality: 'High', quantity: 1, unitFmv: 40, receiptRef: r1.receiptRef, batchId: 'b1' }],
      [goodsA.donationId],
      deps
    );
    expect(drive.files.get(r1.fileId)?.trashed).toBe(false);

    // Cross-type refcount: cash row also references r1 -> deleting goodsB keeps r1 untrashed
    const cashRow = handleDonationSave(
      adminToken,
      { charityId: charity.charityId, donationDate: '2026-06-10', type: 'cash', amount: 50, paymentType: 'Card', receiptRef: r1.receiptRef },
      deps
    );
    handleDonationDelete(adminToken, swapped.saved[0].donationId, deps);
    expect(drive.files.get(r1.fileId)?.trashed).toBe(false);

    // Deleting the final cash row trashes r1
    handleDonationDelete(adminToken, cashRow.donationId, deps);
    expect(drive.files.get(r1.fileId)?.trashed).toBe(true);
  });
});
