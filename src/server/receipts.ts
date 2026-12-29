import type {
  ReceiptFileDownloadResult,
  ReceiptFileUploadInput,
  ReceiptFileUploadResult,
} from '../shared/types';
import {
  ALLOWED_RECEIPT_MIMES,
  MAX_RECEIPT_BYTES,
  extractDriveFileIdFromUrl,
  formatDriveReceiptRef,
  parseReceiptRef,
} from '../shared/receiptRef';

export interface DriveFileLike {
  getId(): string;
  getName(): string;
  getMimeType(): string;
  getBlob(): { getBytes(): number[]; getContentType(): string };
  setTrashed(trashed: boolean): void;
}

export interface DriveFolderLike {
  getFoldersByName(name: string): { hasNext(): boolean; next(): DriveFolderLike };
  createFolder(name: string): DriveFolderLike;
  createFile(blob: unknown): DriveFileLike;
}

export interface DriveServiceLike {
  getRootFoldersByName(name: string): { hasNext(): boolean; next(): DriveFolderLike };
  createRootFolder(name: string): DriveFolderLike;
  getFileById(id: string): DriveFileLike;
  decodeBase64ToBlob(base64Data: string, mimeType: string, filename: string): {
    blob: unknown;
    byteLength: number;
  };
  encodeBytesToBase64(bytes: number[]): string;
}

const ROOT_FOLDER_NAME = 'CharityTrack Receipts';

function defaultDriveService(): DriveServiceLike {
  return {
    getRootFoldersByName: (name) =>
      DriveApp.getFoldersByName(name) as unknown as { hasNext(): boolean; next(): DriveFolderLike },
    createRootFolder: (name) =>
      DriveApp.createFolder(name) as unknown as DriveFolderLike,
    getFileById: (id) => DriveApp.getFileById(id) as unknown as DriveFileLike,
    decodeBase64ToBlob: (base64Data, mimeType, filename) => {
      const bytes = Utilities.base64Decode(base64Data);
      const blob = Utilities.newBlob(bytes, mimeType, filename);
      return { blob, byteLength: bytes.length };
    },
    encodeBytesToBase64: (bytes) => Utilities.base64Encode(bytes),
  };
}

function getOrCreateUserFolder(userId: string, drive: DriveServiceLike): DriveFolderLike {
  const rootIter = drive.getRootFoldersByName(ROOT_FOLDER_NAME);
  const root = rootIter.hasNext() ? rootIter.next() : drive.createRootFolder(ROOT_FOLDER_NAME);
  const userIter = root.getFoldersByName(userId);
  return userIter.hasNext() ? userIter.next() : root.createFolder(userId);
}

export function uploadReceiptToDrive(
  userId: string,
  input: ReceiptFileUploadInput,
  drive: DriveServiceLike = defaultDriveService()
): ReceiptFileUploadResult {
  const mimeType = String(input?.mimeType || '').trim().toLowerCase();
  if (!(ALLOWED_RECEIPT_MIMES as readonly string[]).includes(mimeType)) {
    throw new Error(
      'VALIDATION_ERROR: Unsupported receipt file type. Please upload a PDF, JPG, PNG, or WebP.'
    );
  }
  const base64Data = String(input?.base64Data || '').trim();
  if (!base64Data) {
    throw new Error('VALIDATION_ERROR: Receipt file data is empty.');
  }
  // Quick pre-check before decoding (~4/3 expansion)
  if (base64Data.length > Math.ceil((MAX_RECEIPT_BYTES * 4) / 3) + 64) {
    throw new Error('VALIDATION_ERROR: Receipt file exceeds the 5 MB size limit.');
  }

  const safeName =
    String(input?.filename || 'receipt')
      .replace(/[^A-Za-z0-9._ -]+/g, '_')
      .trim()
      .slice(0, 120) || 'receipt';

  const { blob, byteLength } = drive.decodeBase64ToBlob(base64Data, mimeType, safeName);
  if (byteLength === 0) {
    throw new Error('VALIDATION_ERROR: Receipt file is empty.');
  }
  if (byteLength > MAX_RECEIPT_BYTES) {
    throw new Error('VALIDATION_ERROR: Receipt file exceeds the 5 MB size limit.');
  }

  const folder = getOrCreateUserFolder(userId, drive);
  const created = folder.createFile(blob);
  const fileId = created.getId();
  return {
    fileId,
    filename: safeName,
    receiptRef: formatDriveReceiptRef(fileId, safeName),
  };
}

export function downloadReceiptFromDrive(
  receiptRef: string,
  drive: DriveServiceLike = defaultDriveService()
): ReceiptFileDownloadResult {
  const parsed = parseReceiptRef(receiptRef);
  let fileId = parsed.kind === 'drive' ? parsed.fileId : undefined;
  if (!fileId && parsed.kind === 'url') {
    fileId = extractDriveFileIdFromUrl(parsed.raw) || undefined;
  }
  if (!fileId) {
    throw new Error('NOT_FOUND: This donation does not have a Google Drive receipt.');
  }
  const file = drive.getFileById(fileId);
  const blob = file.getBlob();
  return {
    filename: (parsed.kind === 'drive' ? parsed.label : file.getName()) || 'receipt',
    mimeType: file.getMimeType() || blob.getContentType() || 'application/octet-stream',
    base64Data: drive.encodeBytesToBase64(blob.getBytes()),
  };
}

export function trashDriveReceiptBestEffort(
  receiptRef: string,
  drive: DriveServiceLike = defaultDriveService()
): void {
  const parsed = parseReceiptRef(receiptRef);
  if (parsed.kind !== 'drive' || !parsed.fileId) return;
  try {
    drive.getFileById(parsed.fileId).setTrashed(true);
  } catch {
    // Best-effort cleanup; never block donation update/delete
  }
}
