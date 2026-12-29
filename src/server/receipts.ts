import type {
  ReceiptFileDownloadResult,
  ReceiptFileUploadInput,
  ReceiptFileUploadResult,
  UserRole,
} from '../shared/types';
import {
  ALLOWED_RECEIPT_MIMES,
  MAX_RECEIPT_BYTES,
  extractDriveFileIdFromUrl,
  formatDriveReceiptRef,
  parseReceiptRef,
} from '../shared/receiptRef';

export interface DriveFolderLike {
  getName(): string;
  getParents(): { hasNext(): boolean; next(): DriveFolderLike };
  getFoldersByName(name: string): { hasNext(): boolean; next(): DriveFolderLike };
  createFolder(name: string): DriveFolderLike;
  createFile(blob: unknown): DriveFileLike;
}

export interface DriveFileLike {
  getId(): string;
  getName(): string;
  getMimeType(): string;
  getParents(): { hasNext(): boolean; next(): DriveFolderLike };
  getBlob(): { getBytes(): number[]; getContentType(): string };
  setTrashed(trashed: boolean): void;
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
const MAX_STREAM_BYTES = 15 * 1024 * 1024; // 15 MB cap for streaming pre-existing receipts
const BLOCKED_STREAM_MIMES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
]);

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

/**
 * Verifies a Drive file is a direct child of `CharityTrack Receipts/<userId>`.
 * Prevents cross-user exfiltration or trashing of arbitrary Drive files when
 * the Apps Script runs as USER_DEPLOYING.
 */
function isFileInUserReceiptFolder(file: DriveFileLike, userId: string): boolean {
  const parents = file.getParents();
  while (parents.hasNext()) {
    const parent = parents.next();
    if (parent.getName() !== userId) continue;
    const grandParents = parent.getParents();
    while (grandParents.hasNext()) {
      if (grandParents.next().getName() === ROOT_FOLDER_NAME) {
        return true;
      }
    }
  }
  return false;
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
  user: { userId: string; role: UserRole },
  drive: DriveServiceLike = defaultDriveService()
): ReceiptFileDownloadResult {
  const parsed = parseReceiptRef(receiptRef);
  let fileId: string | undefined;

  if (parsed.kind === 'drive' && parsed.fileId) {
    fileId = parsed.fileId;
  } else if (parsed.kind === 'url') {
    const extracted = extractDriveFileIdFromUrl(parsed.raw);
    if (extracted) {
      // Only the deploying admin/owner may stream linked Google Drive URLs
      // via the script's drive.readonly privilege; non-admins open links directly.
      if (user.role !== 'admin') {
        throw new Error(
          'FORBIDDEN: Linked Drive URLs must be opened directly in Google Drive.'
        );
      }
      fileId = extracted;
    }
  }

  if (!fileId) {
    throw new Error('NOT_FOUND: This donation does not have a Google Drive receipt.');
  }

  const file = drive.getFileById(fileId);
  if (parsed.kind === 'drive' && !isFileInUserReceiptFolder(file, user.userId)) {
    throw new Error('FORBIDDEN: You do not have access to this receipt file.');
  }

  const rawFileMime = String(file.getMimeType() || '').trim().toLowerCase();
  const blob = file.getBlob();
  const bytes = blob.getBytes();
  if (bytes.length > MAX_STREAM_BYTES) {
    throw new Error('VALIDATION_ERROR: Receipt file is too large for inline preview.');
  }

  const resolvedMime = (
    rawFileMime.startsWith('application/vnd.google-apps.')
      ? blob.getContentType() || 'application/pdf'
      : rawFileMime || blob.getContentType() || 'application/octet-stream'
  ).toLowerCase();

  if (BLOCKED_STREAM_MIMES.has(resolvedMime)) {
    throw new Error('VALIDATION_ERROR: Inline preview is not supported for this file type.');
  }

  return {
    filename: (parsed.kind === 'drive' ? parsed.label : file.getName()) || 'receipt',
    mimeType: resolvedMime,
    base64Data: drive.encodeBytesToBase64(bytes),
  };
}

export function trashDriveReceiptBestEffort(
  receiptRef: string,
  userId: string,
  drive: DriveServiceLike = defaultDriveService()
): void {
  const parsed = parseReceiptRef(receiptRef);
  if (parsed.kind !== 'drive' || !parsed.fileId) return;
  try {
    const file = drive.getFileById(parsed.fileId);
    if (!isFileInUserReceiptFolder(file, userId)) return;
    file.setTrashed(true);
  } catch {
    // Best-effort cleanup; never block donation update/delete
  }
}
