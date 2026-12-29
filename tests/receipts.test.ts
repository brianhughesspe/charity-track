import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import {
  formatDriveReceiptRef,
  parseReceiptRef,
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
  handleReceiptGetFile,
  handleReceiptUpload,
  type ApiDeps,
} from '../src/server/api';
import { ensureSchema, TAB_NAMES } from '../src/server/sheets';
import type { PropertyStore } from '../src/server/config';
import type { CacheLike } from '../src/server/catalog';
import { FakeSpreadsheet } from './sheets.test';

class FakeDrive implements DriveServiceLike {
  files = new Map<string, { name: string; mime: string; bytes: number[]; trashed: boolean }>();
  nextId = 1;

  private makeFolder(): DriveFolderLike {
    const folder: DriveFolderLike = {
      getFoldersByName: () => ({ hasNext: () => false, next: () => folder }),
      createFolder: () => folder,
      createFile: (blob: unknown) => {
        const b = blob as { bytes: number[]; mime: string; name: string };
        const id = `file-${this.nextId++}`;
        this.files.set(id, { name: b.name, mime: b.mime, bytes: b.bytes, trashed: false });
        return this.getFileById(id);
      },
    };
    return folder;
  }
  getRootFoldersByName() {
    const f = this.makeFolder();
    return { hasNext: () => false, next: () => f };
  }
  createRootFolder() {
    return this.makeFolder();
  }
  getFileById(id: string): DriveFileLike {
    const entry = this.files.get(id);
    if (!entry) throw new Error('File not found');
    return {
      getId: () => id,
      getName: () => entry.name,
      getMimeType: () => entry.mime,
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
  it('formats and parses drive refs, URLs, and plain text', () => {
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
    expect(parseReceiptRef('20260217_DAFGiving360.pdf').kind).toBe('text');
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

  it('persists receipt on goods donation, enforces ownership on receiptGetFile, and trashes file on delete', () => {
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

    // Owner can view/download
    const downloaded = handleReceiptGetFile(adminToken, goods.donationId, deps);
    expect(downloaded.filename).toBe('dropoff_slip.jpg');
    expect(downloaded.mimeType).toBe('image/jpeg');
    expect(Buffer.from(downloaded.base64Data, 'base64').toString('utf8')).toBe('fake-jpeg-bytes');

    // User B is blocked from viewing User A's receipt
    expect(() => handleReceiptGetFile(userBToken, goods.donationId, deps)).toThrow(/FORBIDDEN/);

    // Deleting donation trashes the Drive file
    handleDonationDelete(adminToken, goods.donationId, deps);
    expect(drive.files.get(uploaded.fileId)?.trashed).toBe(true);
    expect(() => downloadReceiptFromDrive('plain.pdf', drive)).toThrow(/NOT_FOUND/);
  });

  it('streams pre-existing Google Drive URLs via downloadReceiptFromDrive', () => {
    const drive = new FakeDrive();
    drive.files.set('1AbCdEfGhIjKlMnOpQrStUvWxYz', {
      name: '2026_charity_receipt.pdf',
      mime: 'application/pdf',
      bytes: Array.from(Buffer.from('%PDF-1.7-test')),
      trashed: false,
    });
    const file = downloadReceiptFromDrive(
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing',
      drive
    );
    expect(file.filename).toBe('2026_charity_receipt.pdf');
    expect(file.mimeType).toBe('application/pdf');
    expect(Buffer.from(file.base64Data, 'base64').toString('utf8')).toBe('%PDF-1.7-test');
  });
});
