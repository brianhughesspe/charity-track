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
import type { HttpResponseLike } from './auth';
import type { PropertyStore } from './config';

export interface DriveFolderLike {
  getName(): string;
  isAppRoot?(): boolean;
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

export interface BinaryHttpResponseLike extends HttpResponseLike {
  getContent(): number[];
}

export interface BinaryHttpFetcher {
  fetch(url: string, params?: Record<string, unknown>): BinaryHttpResponseLike;
}

export interface DriveRestRuntime {
  http?: BinaryHttpFetcher;
  getOAuthToken?: () => string;
  props?: PropertyStore;
  decodeBase64?: (base64: string) => number[];
  encodeBase64?: (bytes: number[]) => string;
  utf8ToBytes?: (text: string) => number[];
}

interface DriveApiFileMeta {
  id: string;
  name?: string;
  mimeType?: string;
  parents?: string[];
  trashed?: boolean;
  size?: string;
  appProperties?: Record<string, string>;
}

interface InternalRestBlob {
  bytes: number[];
  mimeType: string;
  filename: string;
}

const ROOT_FOLDER_NAME = 'CharityTrack Receipts';
const ROOT_FOLDER_PROP_KEY = 'RECEIPTS_ROOT_FOLDER_ID';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const VALID_DRIVE_FILE_ID_RE = /^[A-Za-z0-9_-]+$/;
const MAX_STREAM_BYTES = 15 * 1024 * 1024; // 15 MB cap for streaming pre-existing receipts
const EXPORTABLE_WORKSPACE_MIMES = new Set([
  'application/vnd.google-apps.document',
  'application/vnd.google-apps.spreadsheet',
  'application/vnd.google-apps.presentation',
  'application/vnd.google-apps.drawing',
]);
const BLOCKED_STREAM_MIMES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
]);

function makeArrayIterator<T>(items: T[]): { hasNext(): boolean; next(): T } {
  let idx = 0;
  return {
    hasNext: () => idx < items.length,
    next: () => items[idx++],
  };
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function parseJsonOrThrow<T>(text: string, action: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Google Drive error while ${action}: malformed JSON response.`);
  }
}

function parseDriveApiError(
  code: number,
  bodyText: string,
  action: string,
  notFoundIsReceiptMissing = false
): Error {
  if (code === 404 && notFoundIsReceiptMissing) {
    return new Error('NOT_FOUND: Receipt file was not found in Google Drive.');
  }
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } };
    detail = String(parsed?.error?.message || '').trim();
  } catch {
    detail = bodyText.trim().slice(0, 200);
  }
  const suffix = detail ? `: ${detail}` : '';
  if (code === 401 || code === 403) {
    return new Error(`Google Drive permission error while ${action} (HTTP ${code})${suffix}`);
  }
  return new Error(`Google Drive error while ${action} (HTTP ${code})${suffix}`);
}

/**
 * Drive v3 REST implementation backed by UrlFetchApp + ScriptApp.getOAuthToken().
 * Uses REST instead of built-in DriveApp because DriveApp rejects the least-privilege
 * `drive.file` scope for writes (`createFolder`, `createFile`, `setTrashed`), whereas
 * Drive v3 natively honors `drive.file` + `drive.readonly` with zero re-authorization.
 */
export function createDriveRestService(runtime: DriveRestRuntime = {}): DriveServiceLike {
  const http: BinaryHttpFetcher = runtime.http ?? {
    fetch: (url, params) =>
      UrlFetchApp.fetch(
        url,
        params as GoogleAppsScript.URL_Fetch.URLFetchRequestOptions
      ) as unknown as BinaryHttpResponseLike,
  };
  const getOAuthToken = runtime.getOAuthToken ?? (() => ScriptApp.getOAuthToken());
  const props: PropertyStore | null =
    runtime.props !== undefined
      ? runtime.props
      : typeof PropertiesService !== 'undefined'
        ? PropertiesService.getScriptProperties()
        : null;
  const decodeBase64 = runtime.decodeBase64 ?? ((b64: string) => Utilities.base64Decode(b64));
  const encodeBase64 = runtime.encodeBase64 ?? ((bytes: number[]) => Utilities.base64Encode(bytes));
  const utf8ToBytes =
    runtime.utf8ToBytes ?? ((text: string) => Utilities.newBlob(text, 'text/plain').getBytes());

  const fetchDrive = (
    url: string,
    opts: {
      method?: 'get' | 'post' | 'patch';
      contentType?: string;
      payload?: string | number[];
    } = {}
  ): BinaryHttpResponseLike => {
    const req: Record<string, unknown> = {
      method: opts.method ?? 'get',
      headers: {
        Authorization: `Bearer ${getOAuthToken()}`,
      },
      muteHttpExceptions: true,
    };
    if (opts.contentType) req.contentType = opts.contentType;
    if (opts.payload !== undefined) req.payload = opts.payload;
    return http.fetch(url, req);
  };

  const fetchJson = <T>(
    url: string,
    action: string,
    opts: {
      method?: 'get' | 'post' | 'patch';
      contentType?: string;
      payload?: string | number[];
      notFoundIsReceiptMissing?: boolean;
    } = {}
  ): T => {
    const res = fetchDrive(url, opts);
    const code = res.getResponseCode();
    const text = res.getContentText();
    if (code < 200 || code >= 300) {
      throw parseDriveApiError(code, text, action, Boolean(opts.notFoundIsReceiptMissing));
    }
    return parseJsonOrThrow<T>(text, action);
  };

  const fetchFolderMetaBestEffort = (folderId: string): DriveApiFileMeta | null => {
    const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?fields=${encodeURIComponent('id,name,mimeType,parents,trashed,appProperties')}`;
    const res = fetchDrive(url, { method: 'get' });
    const code = res.getResponseCode();
    if (code === 403 || code === 404) return null;
    if (code < 200 || code >= 300) {
      throw parseDriveApiError(code, res.getContentText(), 'inspecting receipt folder');
    }
    const meta = parseJsonOrThrow<DriveApiFileMeta>(
      res.getContentText(),
      'inspecting receipt folder'
    );
    if (meta.trashed) return null;
    return meta;
  };

  const makeParentsIterator = (parentIds: string[] | undefined) => {
    const ids = Array.isArray(parentIds) ? parentIds : [];
    const resolved: DriveFolderLike[] = [];
    for (const pid of ids) {
      const meta = fetchFolderMetaBestEffort(pid);
      if (meta && meta.id) {
        resolved.push(makeFolder(meta));
      }
    }
    return makeArrayIterator(resolved);
  };

  const makeFile = (meta: DriveApiFileMeta): DriveFileLike => {
    let cachedParents: DriveFolderLike[] | null = null;
    return {
      getId: () => meta.id,
      getName: () => String(meta.name || ''),
      getMimeType: () => String(meta.mimeType || ''),
      getParents: () => {
        if (cachedParents === null) {
          const iter = makeParentsIterator(meta.parents);
          cachedParents = [];
          while (iter.hasNext()) cachedParents.push(iter.next());
        }
        return makeArrayIterator(cachedParents);
      },
      getBlob: () => {
        const rawMime = String(meta.mimeType || '').trim().toLowerCase();
        const isWorkspaceItem = rawMime.startsWith('application/vnd.google-apps.');
        if (isWorkspaceItem && !EXPORTABLE_WORKSPACE_MIMES.has(rawMime)) {
          throw new Error(
            'VALIDATION_ERROR: Inline preview is not supported for this Google Drive item.'
          );
        }
        if (!isWorkspaceItem && meta.size && Number(meta.size) > MAX_STREAM_BYTES) {
          throw new Error('VALIDATION_ERROR: Receipt file is too large for inline preview.');
        }
        const downloadUrl = isWorkspaceItem
          ? `${DRIVE_API_BASE}/files/${encodeURIComponent(meta.id)}/export?mimeType=${encodeURIComponent('application/pdf')}`
          : `${DRIVE_API_BASE}/files/${encodeURIComponent(meta.id)}?alt=media`;
        const res = fetchDrive(downloadUrl, { method: 'get' });
        const code = res.getResponseCode();
        if (code < 200 || code >= 300) {
          throw parseDriveApiError(code, res.getContentText(), 'downloading receipt', true);
        }
        const bytes = res.getContent();
        const contentType = isWorkspaceItem
          ? 'application/pdf'
          : rawMime || 'application/octet-stream';
        return {
          getBytes: () => bytes,
          getContentType: () => contentType,
        };
      },
      setTrashed: (trashed: boolean) => {
        const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(meta.id)}?fields=id,trashed`;
        fetchJson<DriveApiFileMeta>(url, 'trashing receipt', {
          method: 'patch',
          contentType: 'application/json; charset=UTF-8',
          payload: JSON.stringify({ trashed: Boolean(trashed) }),
          notFoundIsReceiptMissing: true,
        });
      },
    };
  };

  const makeFolder = (meta: DriveApiFileMeta): DriveFolderLike => {
    let cachedParents: DriveFolderLike[] | null = null;
    return {
      getName: () => String(meta.name || ''),
      isAppRoot: () => meta.appProperties?.charityTrackRoot === 'true',
      getParents: () => {
        if (cachedParents === null) {
          const iter = makeParentsIterator(meta.parents);
          cachedParents = [];
          while (iter.hasNext()) cachedParents.push(iter.next());
        }
        return makeArrayIterator(cachedParents);
      },
      getFoldersByName: (childName: string) => {
        const q = `'${escapeDriveQueryValue(meta.id)}' in parents and name = '${escapeDriveQueryValue(childName)}' and mimeType = '${FOLDER_MIME}' and trashed = false and appProperties has { key='charityTrackUserFolder' and value='true' }`;
        const url = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,name,parents,appProperties)')}&pageSize=10`;
        const data = fetchJson<{ files?: DriveApiFileMeta[] }>(url, 'finding user receipt folder');
        const list = Array.isArray(data.files) ? data.files.map(makeFolder) : [];
        return makeArrayIterator(list);
      },
      createFolder: (childName: string) => {
        const url = `${DRIVE_API_BASE}/files?fields=${encodeURIComponent('id,name,parents,appProperties')}`;
        const created = fetchJson<DriveApiFileMeta>(url, 'creating user receipt folder', {
          method: 'post',
          contentType: 'application/json; charset=UTF-8',
          payload: JSON.stringify({
            name: childName,
            mimeType: FOLDER_MIME,
            parents: [meta.id],
            appProperties: { charityTrackUserFolder: 'true' },
          }),
        });
        return makeFolder(created);
      },
      createFile: (blob: unknown) => {
        const fileBlob = blob as InternalRestBlob;
        const boundary = `charitytrack_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        const metadata = {
          name: fileBlob.filename,
          mimeType: fileBlob.mimeType,
          parents: [meta.id],
        };
        const headerText =
          `--${boundary}\r\n` +
          `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
          `${JSON.stringify(metadata)}\r\n` +
          `--${boundary}\r\n` +
          `Content-Type: ${fileBlob.mimeType}\r\n\r\n`;
        const footerText = `\r\n--${boundary}--`;
        const payloadBytes = utf8ToBytes(headerText).concat(
          fileBlob.bytes,
          utf8ToBytes(footerText)
        );
        const url = `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=${encodeURIComponent('id,name,mimeType,parents')}`;
        const created = fetchJson<DriveApiFileMeta>(url, 'uploading receipt', {
          method: 'post',
          contentType: `multipart/related; boundary=${boundary}`,
          payload: payloadBytes,
        });
        return makeFile(created);
      },
    };
  };

  return {
    getRootFoldersByName: (name: string) => {
      if (name === ROOT_FOLDER_NAME && props) {
        try {
          const cachedId = (props.getProperty(ROOT_FOLDER_PROP_KEY) || '').trim();
          if (cachedId) {
            const cachedMeta = fetchFolderMetaBestEffort(cachedId);
            if (
              cachedMeta &&
              cachedMeta.mimeType === FOLDER_MIME &&
              cachedMeta.name === name &&
              cachedMeta.appProperties?.charityTrackRoot === 'true'
            ) {
              return makeArrayIterator([makeFolder(cachedMeta)]);
            }
          }
        } catch {
          // Fall through to appProperties search
        }
      }

      // Only match folders created by CharityTrack (`appProperties`) so `drive.file`
      // never collides with an unowned manually-created folder of the same name.
      const q = `name = '${escapeDriveQueryValue(name)}' and mimeType = '${FOLDER_MIME}' and trashed = false and appProperties has { key='charityTrackRoot' and value='true' }`;
      const url = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,name,parents,appProperties)')}&pageSize=10`;
      const data = fetchJson<{ files?: DriveApiFileMeta[] }>(url, 'finding receipt root folder');
      const files = Array.isArray(data.files) ? data.files : [];
      if (files.length > 0 && name === ROOT_FOLDER_NAME && props) {
        try {
          props.setProperty(ROOT_FOLDER_PROP_KEY, files[0].id);
        } catch {
          // Best-effort cache
        }
      }
      return makeArrayIterator(files.map(makeFolder));
    },

    createRootFolder: (name: string) => {
      const url = `${DRIVE_API_BASE}/files?fields=${encodeURIComponent('id,name,parents,appProperties')}`;
      const created = fetchJson<DriveApiFileMeta>(url, 'creating receipt root folder', {
        method: 'post',
        contentType: 'application/json; charset=UTF-8',
        payload: JSON.stringify({
          name,
          mimeType: FOLDER_MIME,
          appProperties: { charityTrackRoot: 'true' },
        }),
      });
      if (name === ROOT_FOLDER_NAME && props && created.id) {
        try {
          props.setProperty(ROOT_FOLDER_PROP_KEY, created.id);
        } catch {
          // Best-effort cache
        }
      }
      return makeFolder(created);
    },

    getFileById: (id: string) => {
      if (!VALID_DRIVE_FILE_ID_RE.test(id)) {
        throw new Error('NOT_FOUND: Receipt file was not found in Google Drive.');
      }
      const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(id)}?fields=${encodeURIComponent('id,name,mimeType,parents,trashed,size')}`;
      const meta = fetchJson<DriveApiFileMeta>(url, 'loading receipt', {
        notFoundIsReceiptMissing: true,
      });
      if (meta.trashed) {
        throw new Error('NOT_FOUND: Receipt file was not found in Google Drive.');
      }
      return makeFile(meta);
    },

    decodeBase64ToBlob: (base64Data, mimeType, filename) => {
      const bytes = decodeBase64(base64Data);
      const blob: InternalRestBlob = { bytes, mimeType, filename };
      return { blob, byteLength: bytes.length };
    },

    encodeBytesToBase64: (bytes) => encodeBase64(bytes),
  };
}

function defaultDriveService(): DriveServiceLike {
  return createDriveRestService();
}

function getOrCreateUserFolder(userId: string, drive: DriveServiceLike): DriveFolderLike {
  const rootIter = drive.getRootFoldersByName(ROOT_FOLDER_NAME);
  const root = rootIter.hasNext() ? rootIter.next() : drive.createRootFolder(ROOT_FOLDER_NAME);
  const userIter = root.getFoldersByName(userId);
  return userIter.hasNext() ? userIter.next() : root.createFolder(userId);
}

/**
 * Verifies a Drive file is a direct child of the app-owned `CharityTrack Receipts/<userId>`
 * folder. Prevents cross-user exfiltration or trashing of arbitrary Drive files (including
 * manually-created folders with matching names) when Apps Script runs as USER_DEPLOYING.
 */
function isFileInUserReceiptFolder(file: DriveFileLike, userId: string): boolean {
  const parents = file.getParents();
  while (parents.hasNext()) {
    const parent = parents.next();
    if (parent.getName() !== userId) continue;
    const grandParents = parent.getParents();
    while (grandParents.hasNext()) {
      const grandParent = grandParents.next();
      const rootVerified = grandParent.isAppRoot ? grandParent.isAppRoot() : true;
      if (grandParent.getName() === ROOT_FOLDER_NAME && rootVerified) {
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
