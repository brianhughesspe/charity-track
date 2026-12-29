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
  createDriveRestService,
  uploadReceiptToDrive,
  downloadReceiptFromDrive,
  trashDriveReceiptBestEffort,
  type BinaryHttpFetcher,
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

  private makeFolder(name: string, parent?: DriveFolderLike, isRoot = false): DriveFolderLike {
    const children = new Map<string, DriveFolderLike>();
    const folder: DriveFolderLike = {
      getName: () => name,
      isAppRoot: () => isRoot,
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
    const f = this.makeFolder(name, undefined, true);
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

describe('createDriveRestService (Drive v3 REST client)', () => {
  function makeMockRestEnv() {
    const calls: Array<{ url: string; method: string; contentType?: string; payload?: unknown; auth?: string }> = [];
    const propMap = new Map<string, string>();
    const store = new Map<
      string,
      {
        id: string;
        name: string;
        mimeType: string;
        parents?: string[];
        appProperties?: Record<string, string>;
        trashed?: boolean;
        bytes?: number[];
        size?: string;
        forbiddenParent?: boolean;
      }
    >();
    let seq = 1;

    const http: BinaryHttpFetcher = {
      fetch(url, params = {}) {
        expect(params.muteHttpExceptions).toBe(true);
        const method = String(params.method || 'get').toLowerCase();
        const headers = (params.headers || {}) as Record<string, string>;
        const contentType = params.contentType ? String(params.contentType) : undefined;
        calls.push({ url, method, contentType, payload: params.payload, auth: headers.Authorization });

        const jsonRes = (code: number, obj: unknown) => ({
          getResponseCode: () => code,
          getContentText: () => JSON.stringify(obj),
          getContent: () => Array.from(Buffer.from(JSON.stringify(obj))),
        });

        // 1) Multipart file upload
        if (method === 'post' && url.startsWith('https://www.googleapis.com/upload/drive/v3/files')) {
          const boundaryMatch = contentType?.match(/boundary=([^\s;]+)/);
          expect(boundaryMatch).toBeTruthy();
          const boundary = boundaryMatch![1];
          const rawBuf = Buffer.from(params.payload as number[]);
          const delim = Buffer.from(`--${boundary}`);
          const firstIdx = rawBuf.indexOf(delim);
          const secondIdx = rawBuf.indexOf(delim, firstIdx + delim.length);
          const closeIdx = rawBuf.indexOf(Buffer.from(`\r\n--${boundary}--`), secondIdx);
          const part1 = rawBuf.subarray(firstIdx + delim.length, secondIdx).toString('utf8');
          const metaJson = part1.slice(part1.indexOf('\r\n\r\n') + 4).trim();
          const meta = JSON.parse(metaJson) as { name: string; mimeType: string; parents?: string[] };
          const part2Buf = rawBuf.subarray(secondIdx + delim.length, closeIdx);
          const sepIdx = part2Buf.indexOf(Buffer.from('\r\n\r\n'));
          const fileBytes = Array.from(part2Buf.subarray(sepIdx + 4));

          const id = `rest-file-${seq++}`;
          const rec = {
            id,
            name: meta.name,
            mimeType: meta.mimeType,
            parents: meta.parents ?? [],
            trashed: false,
            bytes: fileBytes,
            size: String(fileBytes.length),
          };
          store.set(id, rec);
          return jsonRes(200, { id, name: rec.name, mimeType: rec.mimeType, parents: rec.parents });
        }

        // 2) Create folder (POST /drive/v3/files)
        if (method === 'post' && url.startsWith('https://www.googleapis.com/drive/v3/files')) {
          const body = JSON.parse(String(params.payload)) as {
            name: string;
            mimeType: string;
            parents?: string[];
            appProperties?: Record<string, string>;
          };
          const id = `rest-folder-${seq++}`;
          const rec = {
            id,
            name: body.name,
            mimeType: body.mimeType,
            parents: body.parents ?? [],
            appProperties: body.appProperties,
            trashed: false,
          };
          store.set(id, rec);
          return jsonRes(200, {
            id,
            name: rec.name,
            parents: rec.parents,
            appProperties: rec.appProperties,
          });
        }

        // 3) List folders (GET /drive/v3/files?q=...)
        if (method === 'get' && url.startsWith('https://www.googleapis.com/drive/v3/files?')) {
          const qMatch = url.match(/[?&]q=([^&]+)/);
          const q = qMatch ? decodeURIComponent(qMatch[1]) : '';
          const nameMatch = q.match(/name = '((?:\\'|\\\\|[^'])*)'/);
          const wantedName = nameMatch ? nameMatch[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\') : '';
          const parentMatch = q.match(/'((?:\\'|\\\\|[^'])*)' in parents/);
          const wantedParent = parentMatch ? parentMatch[1] : '';
          const needsRootProp = q.includes('charityTrackRoot');
          const needsUserProp = q.includes('charityTrackUserFolder');

          const matched = Array.from(store.values()).filter((item) => {
            if (item.trashed) return false;
            if (item.mimeType !== 'application/vnd.google-apps.folder') return false;
            if (wantedName && item.name !== wantedName) return false;
            if (wantedParent && !(item.parents ?? []).includes(wantedParent)) return false;
            if (needsRootProp && item.appProperties?.charityTrackRoot !== 'true') return false;
            if (needsUserProp && item.appProperties?.charityTrackUserFolder !== 'true') return false;
            return true;
          });
          return jsonRes(200, {
            files: matched.map((m) => ({
              id: m.id,
              name: m.name,
              parents: m.parents,
              appProperties: m.appProperties,
            })),
          });
        }

        // 4) Export Google Workspace doc to PDF
        const exportMatch = url.match(/\/drive\/v3\/files\/([^/?]+)\/export/);
        if (method === 'get' && exportMatch) {
          const id = decodeURIComponent(exportMatch[1]);
          const rec = store.get(id);
          if (!rec) return jsonRes(404, { error: { message: 'Not found' } });
          const bytes = rec.bytes ?? Array.from(Buffer.from('%PDF-exported'));
          return {
            getResponseCode: () => 200,
            getContentText: () => '',
            getContent: () => bytes,
          };
        }

        // 5) GET /drive/v3/files/{id} (metadata or alt=media)
        const fileIdMatch = url.match(/\/drive\/v3\/files\/([^/?]+)/);
        if (fileIdMatch) {
          const id = decodeURIComponent(fileIdMatch[1]);
          const rec = store.get(id);
          if (!rec) return jsonRes(404, { error: { message: 'File not found' } });
          if (rec.forbiddenParent) {
            return jsonRes(403, { error: { message: 'Insufficient permissions' } });
          }

          if (method === 'patch') {
            const patch = JSON.parse(String(params.payload)) as { trashed?: boolean };
            rec.trashed = Boolean(patch.trashed);
            return jsonRes(200, { id: rec.id, trashed: rec.trashed });
          }

          if (url.includes('alt=media')) {
            const bytes = rec.bytes ?? [];
            return {
              getResponseCode: () => 200,
              getContentText: () => '',
              getContent: () => bytes,
            };
          }

          return jsonRes(200, {
            id: rec.id,
            name: rec.name,
            mimeType: rec.mimeType,
            parents: rec.parents ?? [],
            trashed: Boolean(rec.trashed),
            size: rec.size,
            appProperties: rec.appProperties,
          });
        }

        return jsonRes(500, { error: { message: `Unhandled URL ${url}` } });
      },
    };

    const props: PropertyStore = {
      getProperty: (k) => propMap.get(k) ?? null,
      setProperty: (k, v) => {
        propMap.set(k, v);
      },
    };

    const drive = createDriveRestService({
      http,
      getOAuthToken: () => 'test-oauth-token',
      props,
      decodeBase64: (b64) => Array.from(Buffer.from(b64, 'base64')),
      encodeBase64: (bytes) => Buffer.from(bytes).toString('base64'),
      utf8ToBytes: (text) => Array.from(Buffer.from(text, 'utf8')),
    });

    return { drive, calls, propMap, store };
  }

  it('uploads binary receipt via multipart/related, caches root folder ID, downloads exact bytes, and trashes via PATCH', () => {
    const { drive, calls, propMap, store } = makeMockRestEnv();

    // Seed an unowned manually-created folder with the same name -> must be ignored by appProperties query!
    store.set('manual-folder', {
      id: 'manual-folder',
      name: 'CharityTrack Receipts',
      mimeType: 'application/vnd.google-apps.folder',
      trashed: false,
    });

    // Binary bytes including 0x00, 0xFF, non-UTF8 sequences to prove zero string-encoding corruption
    const originalBytes = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x89, 0xfe];
    const b64 = Buffer.from(originalBytes).toString('base64');

    const uploaded = uploadReceiptToDrive(
      'user-123',
      { filename: 'receipt_photo.jpg', mimeType: 'image/jpeg', base64Data: b64 },
      drive
    );

    expect(uploaded.fileId).toBe('rest-file-3');
    expect(uploaded.receiptRef).toBe('drive:rest-file-3|receipt_photo.jpg');
    expect(propMap.get('RECEIPTS_ROOT_FOLDER_ID')).toBe('rest-folder-1');
    expect(store.get('rest-folder-1')?.appProperties).toEqual({ charityTrackRoot: 'true' });
    expect(store.get('rest-folder-2')?.parents).toEqual(['rest-folder-1']);
    expect(store.get('rest-file-3')?.parents).toEqual(['rest-folder-2']);
    expect(calls.every((c) => c.auth === 'Bearer test-oauth-token')).toBe(true);

    // Second upload reuses cached root folder ID without creating a duplicate root folder
    const uploaded2 = uploadReceiptToDrive(
      'user-123',
      { filename: 'second.pdf', mimeType: 'application/pdf', base64Data: Buffer.from('%PDF-1.7').toString('base64') },
      drive
    );
    expect(store.get(uploaded2.fileId)?.parents).toEqual(['rest-folder-2']);

    // Download verifies ownership chain and returns exact binary bytes
    const downloaded = downloadReceiptFromDrive(
      uploaded.receiptRef,
      { userId: 'user-123', role: 'user' },
      drive
    );
    expect(downloaded.mimeType).toBe('image/jpeg');
    expect(Array.from(Buffer.from(downloaded.base64Data, 'base64'))).toEqual(originalBytes);

    // Cross-user download is forbidden
    expect(() =>
      downloadReceiptFromDrive(uploaded.receiptRef, { userId: 'other-user', role: 'user' }, drive)
    ).toThrow(/FORBIDDEN/);

    // Trash via PATCH marks file trashed
    trashDriveReceiptBestEffort(uploaded.receiptRef, 'user-123', drive);
    expect(store.get(uploaded.fileId)?.trashed).toBe(true);
    expect(() =>
      downloadReceiptFromDrive(uploaded.receiptRef, { userId: 'user-123', role: 'user' }, drive)
    ).toThrow(/NOT_FOUND/);
  });

  it('exports Google Workspace docs to PDF for admin Drive URLs and safely rejects forged files with 403 parent', () => {
    const { drive, store } = makeMockRestEnv();

    store.set('gdoc-1', {
      id: 'gdoc-1',
      name: 'Tax Receipt Doc',
      mimeType: 'application/vnd.google-apps.document',
      bytes: Array.from(Buffer.from('%PDF-exported-doc')),
    });

    const exported = downloadReceiptFromDrive(
      'https://drive.google.com/file/d/gdoc-1/view',
      { userId: 'admin-1', role: 'admin' },
      drive
    );
    expect(exported.mimeType).toBe('application/pdf');
    expect(Buffer.from(exported.base64Data, 'base64').toString('utf8')).toBe('%PDF-exported-doc');

    // Forged drive ref whose parent returns HTTP 403 must throw FORBIDDEN (not raw Drive HTTP error)
    store.set('unreadable-parent', {
      id: 'unreadable-parent',
      name: 'Secret',
      mimeType: 'application/vnd.google-apps.folder',
      forbiddenParent: true,
    });
    store.set('forged-file', {
      id: 'forged-file',
      name: 'secret.pdf',
      mimeType: 'application/pdf',
      parents: ['unreadable-parent'],
    });
    expect(() =>
      downloadReceiptFromDrive('drive:forged-file|secret.pdf', { userId: 'user-1', role: 'user' }, drive)
    ).toThrow(/FORBIDDEN/);
  });

  it('rejects manually-created CharityTrack Receipts/<userId> folders, recovers trashed cached root, enforces size cap pre-download, and escapes query strings', () => {
    const { drive, calls, propMap, store } = makeMockRestEnv();

    // Manually-created folder tree matching CharityTrack Receipts/user-1 WITHOUT appProperties
    store.set('manual-root', {
      id: 'manual-root',
      name: 'CharityTrack Receipts',
      mimeType: 'application/vnd.google-apps.folder',
      trashed: false,
    });
    store.set('manual-user', {
      id: 'manual-user',
      name: 'user-1',
      mimeType: 'application/vnd.google-apps.folder',
      parents: ['manual-root'],
      trashed: false,
    });
    store.set('manual-receipt', {
      id: 'manual-receipt',
      name: 'private.pdf',
      mimeType: 'application/pdf',
      parents: ['manual-user'],
      bytes: Array.from(Buffer.from('%PDF')),
      size: '4',
    });

    // Must fail closed on forged drive: ref inside manually-created folder
    expect(() =>
      downloadReceiptFromDrive(
        'drive:manual-receipt|private.pdf',
        { userId: 'user-1', role: 'user' },
        drive
      )
    ).toThrow(/FORBIDDEN/);
    trashDriveReceiptBestEffort('drive:manual-receipt|private.pdf', 'user-1', drive);
    expect(store.get('manual-receipt')?.trashed).toBeUndefined();

    // Stale/trashed cached root ID recovers by creating a fresh app-owned root folder
    propMap.set('RECEIPTS_ROOT_FOLDER_ID', 'missing-root-id');
    const up = uploadReceiptToDrive(
      "o'brien\\u1",
      {
        filename: 'slip.png',
        mimeType: 'image/png',
        base64Data: Buffer.from([137, 80, 78, 71]).toString('base64'),
      },
      drive
    );
    const createdRootId = propMap.get('RECEIPTS_ROOT_FOLDER_ID')!;
    expect(createdRootId).not.toBe('missing-root-id');
    expect(store.get(createdRootId)?.appProperties).toEqual({ charityTrackRoot: 'true' });

    // Second upload for same quote/backslash userId finds the tagged user subfolder cleanly
    const up2 = uploadReceiptToDrive(
      "o'brien\\u1",
      {
        filename: 'slip2.png',
        mimeType: 'image/png',
        base64Data: Buffer.from([137, 80, 78, 71]).toString('base64'),
      },
      drive
    );
    expect(store.get(up2.fileId)?.parents).toEqual(store.get(up.fileId)?.parents);

    // Trashing parent folder causes ownership check to fail closed
    const userFolderId = store.get(up.fileId)!.parents![0];
    store.get(userFolderId)!.trashed = true;
    expect(() =>
      downloadReceiptFromDrive(up.receiptRef, { userId: "o'brien\\u1", role: 'user' }, drive)
    ).toThrow(/FORBIDDEN/);

    // Oversized file (>15 MB) rejected BEFORE calling ?alt=media
    store.set('huge-file', {
      id: 'huge-file',
      name: 'video.pdf',
      mimeType: 'application/pdf',
      size: String(20 * 1024 * 1024),
    });
    const beforeMediaCalls = calls.filter((c) => c.url.includes('alt=media')).length;
    expect(() =>
      downloadReceiptFromDrive(
        'https://drive.google.com/file/d/huge-file/view',
        { userId: 'admin-1', role: 'admin' },
        drive
      )
    ).toThrow(/too large for inline preview/i);
    expect(calls.filter((c) => c.url.includes('alt=media')).length).toBe(beforeMediaCalls);

    // Non-exportable Google Workspace item (e.g. Drive folder) throws VALIDATION_ERROR
    store.set('gfolder-1', {
      id: 'gfolder-1',
      name: 'Some Folder',
      mimeType: 'application/vnd.google-apps.folder',
    });
    expect(() =>
      downloadReceiptFromDrive(
        'https://drive.google.com/file/d/gfolder-1/view',
        { userId: 'admin-1', role: 'admin' },
        drive
      )
    ).toThrow(/VALIDATION_ERROR/);

    // Invalid drive fileId like ".." rejected before any network fetch
    const callsBeforeInvalid = calls.length;
    expect(() =>
      downloadReceiptFromDrive('drive:..|bad.pdf', { userId: 'user-1', role: 'user' }, drive)
    ).toThrow(/NOT_FOUND/);
    expect(calls.length).toBe(callsBeforeInvalid);
  });

  it('surfaces contextual errors for HTTP 401/403/404/500 and non-JSON responses', () => {
    const makeErrDrive = (code: number, body: string) =>
      createDriveRestService({
        http: {
          fetch: () => ({
            getResponseCode: () => code,
            getContentText: () => body,
            getContent: () => [],
          }),
        },
        getOAuthToken: () => 'tok',
        props: { getProperty: () => null, setProperty: () => {} },
        decodeBase64: (b) => Array.from(Buffer.from(b, 'base64')),
        encodeBase64: (b) => Buffer.from(b).toString('base64'),
        utf8ToBytes: (t) => Array.from(Buffer.from(t, 'utf8')),
      });

    expect(() => makeErrDrive(401, JSON.stringify({ error: { message: 'Invalid Credentials' } })).createRootFolder('x')).toThrow(
      /permission error while creating receipt root folder \(HTTP 401\): Invalid Credentials/i
    );
    expect(() => makeErrDrive(403, '<html>Forbidden</html>').createRootFolder('x')).toThrow(
      /permission error while creating receipt root folder \(HTTP 403\): <html>Forbidden<\/html>/i
    );
    expect(() =>
      makeErrDrive(404, JSON.stringify({ error: { message: 'Parent deleted' } })).createRootFolder('x')
    ).toThrow(/Google Drive error while creating receipt root folder \(HTTP 404\): Parent deleted/i);
    expect(() => makeErrDrive(500, 'Internal error').getFileById('abc123')).toThrow(
      /Google Drive error while loading receipt \(HTTP 500\)/i
    );
    expect(() => makeErrDrive(200, 'not-json').getFileById('abc123')).toThrow(
      /malformed JSON response/i
    );
  });
});
