import type {
  AppBootstrapResponse,
  AuthMeResponse,
  CatalogItem,
  CatalogSuggestion,
  CharityDefaultType,
  CharityInput,
  CharityRecord,
  CpiPreviewItem,
  CpiPreviewResult,
  DonationBatchSaveResult,
  DonationInput,
  DonationRecord,
  DonationType,
  GoodsQuality,
  IrsCharityDetail,
  IrsLookupResponse,
  PaymentType,
  PdfReceiptResult,
  PromoteSuggestionPayload,
  ReceiptFileDownloadResult,
  ReceiptFileUploadInput,
  ReceiptFileUploadResult,
  SuggestionStatus,
  YearDonationsResponse,
  YearSummary,
} from '../shared/types';
import { parseReceiptRefs } from '../shared/receiptRef';
import { suggestDisplayCategory } from '../shared/catalogTree';
import {
  round2,
  sanitizeSheetCell,
  validateCharityInput,
  validateDonationInput,
} from '../shared/validation';
import { buildAnnualReceiptHtml } from '../shared/pdfTemplate';
import { requireAdmin, requireSession, type AuthDeps } from './auth';
import { getAppConfig, setAllowSignups } from './config';
import {
  getCatalogItems,
  invalidateCatalogCache,
  setCatalogItemActive,
} from './catalog';
import { getIrsCharityDetail, lookupIrsCharities } from './propublica';
import { applyCpiRefresh, previewCpiRefresh } from './bls';
import {
  downloadReceiptFromDrive,
  trashDriveReceiptBestEffort,
  uploadReceiptToDrive,
  type DriveServiceLike,
} from './receipts';
import {
  TAB_NAMES,
  appendTableRow,
  deleteTableRow,
  ensureSchema,
  generateUuid,
  getActiveSpreadsheet,
  readTableRows,
  updateTableRow,
  withScriptLock,
} from './sheets';

export interface ApiDeps extends AuthDeps {
  renderPdfBase64?: (html: string) => string;
  drive?: DriveServiceLike;
}

function defaultRenderPdfBase64(html: string): string {
  const blob = Utilities.newBlob(html, 'text/html', 'receipt.html').getAs('application/pdf');
  return Utilities.base64Encode(blob.getBytes());
}

function rowToCharity(row: unknown[]): CharityRecord {
  return {
    charityId: String(row[0] ?? ''),
    userId: String(row[1] ?? ''),
    name: String(row[2] ?? ''),
    address: String(row[3] ?? ''),
    ein: String(row[4] ?? ''),
    defaultType: (String(row[5] || 'both') as CharityDefaultType),
    archived: row[6] === true || String(row[6]).toLowerCase() === 'true',
    createdAt: String(row[7] ?? ''),
  };
}

function charityToRow(c: CharityRecord): unknown[] {
  return [
    c.charityId,
    c.userId,
    sanitizeSheetCell(c.name),
    sanitizeSheetCell(c.address),
    c.ein,
    c.defaultType,
    c.archived,
    c.createdAt,
  ];
}

const MONTH_MAP: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

export function formatDateYmd(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    if (typeof Utilities !== 'undefined' && Utilities.formatDate) {
      const tz =
        typeof Session !== 'undefined' && Session.getScriptTimeZone
          ? Session.getScriptTimeZone()
          : 'America/Chicago';
      return Utilities.formatDate(raw, tz, 'yyyy-MM-dd');
    }
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const isoPrefix = /^(\d{4}-\d{2}-\d{2})T/.exec(str);
  if (isoPrefix) return isoPrefix[1];
  // Parse literal month/day/year from verbose JS Date strings without local TZ shift
  const verbose = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\s+(\d{4})\b/i.exec(str);
  if (verbose) {
    const mm = MONTH_MAP[verbose[1].toLowerCase()];
    const dd = verbose[2].padStart(2, '0');
    return `${verbose[3]}-${mm}-${dd}`;
  }
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return str;
}

function rowToDonation(row: unknown[]): DonationRecord {
  const type = (String(row[5] || 'goods') === 'cash' ? 'cash' : 'goods') as DonationType;
  return {
    donationId: String(row[0] ?? ''),
    userId: String(row[1] ?? ''),
    taxYear: Number(row[2] ?? 0),
    charityId: String(row[3] ?? ''),
    donationDate: formatDateYmd(row[4]),
    type,
    itemName: String(row[6] ?? ''),
    category: String(row[7] ?? ''),
    quality: String(row[8] ?? '') as GoodsQuality | '',
    quantity: row[9] === '' || row[9] === null || row[9] === undefined ? null : Number(row[9]),
    unitFmv: row[10] === '' || row[10] === null || row[10] === undefined ? null : Number(row[10]),
    paymentType: String(row[11] ?? '') as PaymentType | '',
    receiptRef: String(row[12] ?? ''),
    totalValue: Number(row[13] ?? 0),
    notes: String(row[14] ?? ''),
    sourceKey: String(row[15] ?? ''),
    batchId: String(row[18] ?? '').trim(),
    createdAt: String(row[16] ?? ''),
    updatedAt: String(row[17] ?? ''),
  };
}

function donationToRow(d: DonationRecord): unknown[] {
  return [
    d.donationId,
    d.userId,
    d.taxYear,
    d.charityId,
    d.donationDate,
    d.type,
    d.itemName,
    d.category,
    d.quality,
    d.quantity ?? '',
    d.unitFmv ?? '',
    d.paymentType,
    d.receiptRef,
    d.totalValue,
    d.notes,
    d.sourceKey,
    d.createdAt,
    d.updatedAt,
    d.batchId || '',
  ];
}

function collectRemovedDriveRefs(
  oldReceiptRef: string,
  newReceiptRef: string
): Array<{ raw: string; fileId: string }> {
  const newFileIds = new Set(
    parseReceiptRefs(newReceiptRef)
      .filter((r) => r.kind === 'drive' && r.fileId)
      .map((r) => r.fileId!)
  );
  const removed: Array<{ raw: string; fileId: string }> = [];
  for (const oldRef of parseReceiptRefs(oldReceiptRef)) {
    if (oldRef.kind === 'drive' && oldRef.fileId && !newFileIds.has(oldRef.fileId)) {
      removed.push({ raw: oldRef.raw, fileId: oldRef.fileId });
    }
  }
  return removed;
}

function isDriveFileReferencedInRows(
  rows: unknown[][],
  userId: string,
  fileId: string
): boolean {
  for (const row of rows) {
    if (String(row[1] ?? '') !== userId) continue;
    const refs = parseReceiptRefs(String(row[12] ?? ''));
    if (refs.some((r) => r.kind === 'drive' && r.fileId === fileId)) {
      return true;
    }
  }
  return false;
}

function trashUnreferencedDriveRefs(
  candidates: Array<{ raw: string; fileId: string }>,
  remainingRows: unknown[][],
  userId: string,
  drive?: DriveServiceLike
): void {
  const seen = new Set<string>();
  for (const ref of candidates) {
    if (seen.has(ref.fileId)) continue;
    seen.add(ref.fileId);
    if (!isDriveFileReferencedInRows(remainingRows, userId, ref.fileId)) {
      trashDriveReceiptBestEffort(ref.raw, userId, drive);
    }
  }
}

function rowToSuggestion(row: unknown[]): CatalogSuggestion {
  return {
    suggestionId: String(row[0] ?? ''),
    normalizedName: String(row[1] ?? ''),
    itemName: String(row[2] ?? ''),
    suggestedCategory: String(row[3] ?? ''),
    suggestedHigh: Number(row[4] ?? 0),
    suggestedMedium: Number(row[5] ?? 0),
    timesDonated: Number(row[6] ?? 1),
    status: (String(row[7] || 'pending') as SuggestionStatus),
    submittedBy: String(row[8] ?? ''),
    createdAt: String(row[9] ?? ''),
  };
}

function suggestionToRow(s: CatalogSuggestion): unknown[] {
  return [
    s.suggestionId,
    sanitizeSheetCell(s.normalizedName),
    sanitizeSheetCell(s.itemName),
    sanitizeSheetCell(s.suggestedCategory),
    s.suggestedHigh,
    s.suggestedMedium,
    s.timesDonated,
    s.status,
    s.submittedBy,
    s.createdAt,
  ];
}

export function computeYearSummary(donations: DonationRecord[]): YearSummary {
  let goodsTotal = 0;
  let goodsItemCount = 0;
  let goodsEntryCount = 0;
  let cashTotal = 0;
  let cashEntryCount = 0;

  for (const d of donations) {
    if (d.type === 'goods') {
      goodsTotal += d.totalValue;
      goodsItemCount += d.quantity ?? 1;
      goodsEntryCount++;
    } else {
      cashTotal += d.totalValue;
      cashEntryCount++;
    }
  }

  return {
    totalDeductible: round2(goodsTotal + cashTotal),
    goodsTotal: round2(goodsTotal),
    goodsItemCount,
    goodsEntryCount,
    cashTotal: round2(cashTotal),
    cashEntryCount,
  };
}

export function handleAuthGetMe(token: string, deps: ApiDeps = {}): AuthMeResponse {
  const user = requireSession(token, deps);
  return buildAuthMeForUser(user, deps);
}

function buildAuthMeForUser(
  user: ReturnType<typeof requireSession>,
  deps: ApiDeps = {}
): AuthMeResponse {
  const resp: AuthMeResponse = {
    user: {
      userId: user.userId,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
    },
  };
  if (user.role === 'admin') {
    const cfg = getAppConfig(deps.props, deps.getServiceUrl, deps.getLock);
    resp.allowSignups = cfg.allowSignups;
    const ss = deps.ss ?? getActiveSpreadsheet();
    const sugSheet = ss.getSheetByName(TAB_NAMES.SUGGESTIONS);
    if (sugSheet) {
      resp.pendingSuggestionsCount = readTableRows(sugSheet)
        .map(rowToSuggestion)
        .filter((s) => s.status === 'pending').length;
    } else {
      resp.pendingSuggestionsCount = 0;
    }
  }
  return resp;
}

function hashStrFnv1a(acc: number, s: string): number {
  let h = acc;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // Separator byte prevents boundary collisions ("ab"+"c" vs "a"+"bc")
  h ^= 0x1f;
  return Math.imul(h, 16777619);
}

function computeCatalogHash(items: CatalogItem[]): string {
  let acc = 2166136261;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    acc = hashStrFnv1a(acc, String(it.rowIndex));
    acc = hashStrFnv1a(acc, it.category);
    acc = hashStrFnv1a(acc, it.sub1);
    acc = hashStrFnv1a(acc, it.sub2);
    acc = hashStrFnv1a(acc, it.sub3);
    acc = hashStrFnv1a(acc, it.displayCategory);
    acc = hashStrFnv1a(acc, it.item);
    acc = hashStrFnv1a(acc, String(Math.round(it.effectiveHigh * 100)));
    acc = hashStrFnv1a(acc, String(Math.round(it.effectiveMedium * 100)));
    acc = hashStrFnv1a(acc, it.active ? '1' : '0');
    acc = hashStrFnv1a(acc, it.lastUpdated);
  }
  return `v2:${items.length}:${acc >>> 0}`;
}

export function handleAppBootstrap(
  token: string,
  knownCatalogHash = '',
  deps: ApiDeps = {}
): AppBootstrapResponse {
  const user = requireSession(token, deps);
  const ss = deps.ss ?? getActiveSpreadsheet();
  const cfg = getAppConfig(deps.props, deps.getServiceUrl, deps.getLock);
  ensureSchema(ss, cfg.adminEmail);

  const me = buildAuthMeForUser(user, deps);
  const charitiesSheet = ss.getSheetByName(TAB_NAMES.CHARITIES)!;
  const donationsSheet = ss.getSheetByName(TAB_NAMES.DONATIONS)!;

  const charities = readTableRows(charitiesSheet)
    .map(rowToCharity)
    .filter((c) => c.userId === user.userId);

  const donations = readTableRows(donationsSheet)
    .map(rowToDonation)
    .filter((d) => d.userId === user.userId)
    .sort((a, b) => b.donationDate.localeCompare(a.donationDate));

  const yearSet = new Set<number>([new Date().getFullYear()]);
  for (const d of donations) {
    if (d.taxYear > 0) yearSet.add(d.taxYear);
  }
  const availableYears = Array.from(yearSet).sort((a, b) => b - a);

  const catalogItems = getCatalogItems(user.role === 'admin', ss, deps.cache);
  const catalogHash = computeCatalogHash(catalogItems);

  return {
    me,
    availableYears,
    charities,
    donations,
    catalogHash,
    ...(knownCatalogHash && knownCatalogHash === catalogHash ? {} : { catalog: catalogItems }),
  };
}

export function handleCatalogGetItems(token: string, deps: ApiDeps = {}): CatalogItem[] {
  const user = requireSession(token, deps);
  return getCatalogItems(user.role === 'admin', deps.ss, deps.cache);
}

function getYearDataForUser(
  userId: string,
  taxYear: number,
  deps: ApiDeps = {}
): YearDonationsResponse {
  const ss = deps.ss ?? getActiveSpreadsheet();
  const cfg = getAppConfig(deps.props, deps.getServiceUrl, deps.getLock);
  ensureSchema(ss, cfg.adminEmail);

  const charitiesSheet = ss.getSheetByName(TAB_NAMES.CHARITIES)!;
  const donationsSheet = ss.getSheetByName(TAB_NAMES.DONATIONS)!;

  const charities = readTableRows(charitiesSheet)
    .map(rowToCharity)
    .filter((c) => c.userId === userId);

  const allUserDonations = readTableRows(donationsSheet)
    .map(rowToDonation)
    .filter((d) => d.userId === userId);

  const yearSet = new Set<number>([new Date().getFullYear()]);
  for (const d of allUserDonations) {
    if (d.taxYear > 0) yearSet.add(d.taxYear);
  }
  const availableYears = Array.from(yearSet).sort((a, b) => b - a);
  const targetYear = Number(taxYear) || availableYears[0];

  const yearDonations = allUserDonations
    .filter((d) => d.taxYear === targetYear)
    .sort((a, b) => b.donationDate.localeCompare(a.donationDate));

  return {
    taxYear: targetYear,
    availableYears,
    charities,
    donations: yearDonations,
    summary: computeYearSummary(yearDonations),
  };
}

export function handleDonationsGetYear(
  token: string,
  taxYear: number,
  deps: ApiDeps = {}
): YearDonationsResponse {
  const user = requireSession(token, deps);
  return getYearDataForUser(user.userId, taxYear, deps);
}

export function handleDonationSave(
  token: string,
  input: DonationInput,
  deps: ApiDeps = {}
): DonationRecord {
  const user = requireSession(token, deps);
  const validated = validateDonationInput(input);
  if (!validated.valid) {
    throw new Error(`VALIDATION_ERROR: ${validated.errors.join(' ')}`);
  }

  const ss = deps.ss ?? getActiveSpreadsheet();
  const nowIso = new Date((deps.nowMs ?? Date.now)()).toISOString();

  return withScriptLock(
    () => {
      ensureSchema(ss);
      const charitiesSheet = ss.getSheetByName(TAB_NAMES.CHARITIES)!;
      const donationsSheet = ss.getSheetByName(TAB_NAMES.DONATIONS)!;

      // Verify charity ownership
      const ownedCharity = readTableRows(charitiesSheet)
        .map(rowToCharity)
        .find((c) => c.charityId === validated.sanitized.charityId && c.userId === user.userId);
      if (!ownedCharity) {
        throw new Error('FORBIDDEN: Charity not found or does not belong to your account.');
      }

      const s = validated.sanitized;
      const existingRows = readTableRows(donationsSheet);

      if (s.donationId) {
        const idx = existingRows.findIndex((r) => String(r[0]) === s.donationId);
        if (idx === -1) {
          throw new Error('NOT_FOUND: Donation not found.');
        }
        const existing = rowToDonation(existingRows[idx]);
        if (existing.userId !== user.userId) {
          throw new Error('FORBIDDEN: You cannot edit another user’s donation.');
        }
        if (
          input.expectedUpdatedAt &&
          existing.updatedAt &&
          existing.updatedAt !== input.expectedUpdatedAt
        ) {
          throw new Error(
            'CONFLICT: This donation was updated elsewhere. Refresh to see the latest version.'
          );
        }

        const updated: DonationRecord = {
          ...existing,
          taxYear: validated.taxYear,
          charityId: s.charityId,
          donationDate: s.donationDate,
          type: s.type,
          itemName: s.type === 'goods' ? String(s.itemName || '') : '',
          category: s.type === 'goods' ? String(s.category || '') : '',
          quality: s.type === 'goods' ? (s.quality ?? 'High') : '',
          quantity: s.type === 'goods' ? Number(s.quantity) : null,
          unitFmv: s.type === 'goods' ? Number(s.unitFmv) : null,
          paymentType: s.type === 'cash' ? (s.paymentType ?? 'Cash') : '',
          receiptRef: String(s.receiptRef || ''),
          totalValue: validated.totalValue,
          notes: String(s.notes || ''),
          batchId: s.batchId !== undefined ? s.batchId : existing.batchId || '',
          updatedAt: nowIso,
        };
        const updatedRow = donationToRow(updated);
        updateTableRow(donationsSheet, idx + 2, updatedRow);
        existingRows[idx] = updatedRow;
        const removedRefs = collectRemovedDriveRefs(existing.receiptRef, updated.receiptRef);
        trashUnreferencedDriveRefs(removedRefs, existingRows, user.userId, deps.drive);
        return updated;
      }

      const created: DonationRecord = {
        donationId: generateUuid(),
        userId: user.userId,
        taxYear: validated.taxYear,
        charityId: s.charityId,
        donationDate: s.donationDate,
        type: s.type,
        itemName: s.type === 'goods' ? String(s.itemName || '') : '',
        category: s.type === 'goods' ? String(s.category || '') : '',
        quality: s.type === 'goods' ? (s.quality ?? 'High') : '',
        quantity: s.type === 'goods' ? Number(s.quantity) : null,
        unitFmv: s.type === 'goods' ? Number(s.unitFmv) : null,
        paymentType: s.type === 'cash' ? (s.paymentType ?? 'Cash') : '',
        receiptRef: String(s.receiptRef || ''),
        totalValue: validated.totalValue,
        notes: String(s.notes || ''),
        sourceKey: '',
        batchId: s.batchId || '',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      appendTableRow(donationsSheet, donationToRow(created));

      // Log custom goods item to Catalog_Suggestions queue
      if (created.type === 'goods' && s.isCustomItem && created.itemName) {
        recordCustomItemSuggestion(
          ss,
          created.itemName,
          created.category || 'General',
          created.unitFmv ?? 0,
          user.userId,
          nowIso
        );
      }

      return created;
    },
    10000,
    deps.getLock
  );
}

export function handleDonationSaveBatch(
  token: string,
  inputs: DonationInput[],
  deleteIds: string[] = [],
  deps: ApiDeps = {}
): DonationBatchSaveResult {
  const user = requireSession(token, deps);
  const safeInputs = Array.isArray(inputs) ? inputs : [];
  const safeDeleteIds = Array.isArray(deleteIds)
    ? Array.from(new Set(deleteIds.map((id) => String(id || '').trim()).filter(Boolean)))
    : [];

  if (safeInputs.length === 0 && safeDeleteIds.length === 0) {
    return { saved: [], deletedIds: [] };
  }
  if (safeInputs.length > 50) {
    throw new Error('VALIDATION_ERROR: Batch save is limited to 50 donations at a time.');
  }
  if (safeDeleteIds.length > 50) {
    throw new Error('VALIDATION_ERROR: Batch delete is limited to 50 donations at a time.');
  }

  const validatedList = safeInputs.map((inp, idx) => {
    const res = validateDonationInput(inp);
    if (!res.valid) {
      throw new Error(`VALIDATION_ERROR: Item ${idx + 1}: ${res.errors.join(' ')}`);
    }
    return { raw: inp, ...res };
  });

  const deleteIdSet = new Set(safeDeleteIds);
  const seenUpdateIds = new Set<string>();
  for (const item of validatedList) {
    const id = item.sanitized.donationId;
    if (!id) continue;
    if (deleteIdSet.has(id)) {
      throw new Error('VALIDATION_ERROR: A donation cannot be both updated and deleted in the same batch.');
    }
    if (seenUpdateIds.has(id)) {
      throw new Error('VALIDATION_ERROR: Duplicate donationId in batch.');
    }
    seenUpdateIds.add(id);
  }

  const ss = deps.ss ?? getActiveSpreadsheet();
  const cfg = getAppConfig(deps.props, deps.getServiceUrl, deps.getLock);
  const nowIso = new Date((deps.nowMs ?? Date.now)()).toISOString();

  return withScriptLock(
    () => {
      ensureSchema(ss, cfg.adminEmail, nowIso);
      const charitiesSheet = ss.getSheetByName(TAB_NAMES.CHARITIES)!;
      const donationsSheet = ss.getSheetByName(TAB_NAMES.DONATIONS)!;

      const ownedCharityIds = new Set(
        readTableRows(charitiesSheet)
          .map(rowToCharity)
          .filter((c) => c.userId === user.userId)
          .map((c) => c.charityId)
      );

      for (const item of validatedList) {
        if (!ownedCharityIds.has(item.sanitized.charityId)) {
          throw new Error('FORBIDDEN: Charity not found or does not belong to your account.');
        }
      }

      const existingRows = readTableRows(donationsSheet);
      const existingIndexById = new Map<string, number>();
      for (let i = 0; i < existingRows.length; i++) {
        existingIndexById.set(String(existingRows[i][0] ?? ''), i);
      }

      // Pre-validate ALL update and delete targets before mutating any sheet row (atomicity)
      for (const item of validatedList) {
        const s = item.sanitized;
        if (!s.donationId) continue;
        const idx = existingIndexById.get(s.donationId);
        if (idx === undefined) throw new Error('NOT_FOUND: Donation not found.');
        const existing = rowToDonation(existingRows[idx]);
        if (existing.userId !== user.userId) {
          throw new Error('FORBIDDEN: You cannot edit another user’s donation.');
        }
        if (
          item.raw.expectedUpdatedAt &&
          existing.updatedAt &&
          existing.updatedAt !== item.raw.expectedUpdatedAt
        ) {
          throw new Error(
            'CONFLICT: This donation was updated elsewhere. Refresh to see the latest version.'
          );
        }
      }

      const deleteIndices: number[] = [];
      for (const delId of safeDeleteIds) {
        const idx = existingIndexById.get(delId);
        if (idx === undefined) throw new Error('NOT_FOUND: Donation not found.');
        const existing = rowToDonation(existingRows[idx]);
        if (existing.userId !== user.userId) {
          throw new Error('FORBIDDEN: You cannot delete another user’s donation.');
        }
        deleteIndices.push(idx);
      }

      const saved: DonationRecord[] = [];
      const rowsToAppend: unknown[][] = [];
      const customSuggestions: Array<{ name: string; category: string; fmv: number }> = [];
      const receiptsToCheck: Array<{ raw: string; fileId: string }> = [];

      for (const item of validatedList) {
        const s = item.sanitized;
        if (s.donationId) {
          const idx = existingIndexById.get(s.donationId)!;
          const existing = rowToDonation(existingRows[idx]);
          const updated: DonationRecord = {
            ...existing,
            taxYear: item.taxYear,
            charityId: s.charityId,
            donationDate: s.donationDate,
            type: s.type,
            itemName: s.type === 'goods' ? String(s.itemName || '') : '',
            category: s.type === 'goods' ? String(s.category || '') : '',
            quality: s.type === 'goods' ? (s.quality ?? 'High') : '',
            quantity: s.type === 'goods' ? Number(s.quantity) : null,
            unitFmv: s.type === 'goods' ? Number(s.unitFmv) : null,
            paymentType: s.type === 'cash' ? (s.paymentType ?? 'Cash') : '',
            receiptRef: String(s.receiptRef || ''),
            totalValue: item.totalValue,
            notes: String(s.notes || ''),
            batchId: s.batchId !== undefined ? s.batchId : existing.batchId || '',
            updatedAt: nowIso,
          };
          const updatedRow = donationToRow(updated);
          updateTableRow(donationsSheet, idx + 2, updatedRow);
          existingRows[idx] = updatedRow;
          receiptsToCheck.push(...collectRemovedDriveRefs(existing.receiptRef, updated.receiptRef));
          saved.push(updated);
        } else {
          const created: DonationRecord = {
            donationId: generateUuid(),
            userId: user.userId,
            taxYear: item.taxYear,
            charityId: s.charityId,
            donationDate: s.donationDate,
            type: s.type,
            itemName: s.type === 'goods' ? String(s.itemName || '') : '',
            category: s.type === 'goods' ? String(s.category || '') : '',
            quality: s.type === 'goods' ? (s.quality ?? 'High') : '',
            quantity: s.type === 'goods' ? Number(s.quantity) : null,
            unitFmv: s.type === 'goods' ? Number(s.unitFmv) : null,
            paymentType: s.type === 'cash' ? (s.paymentType ?? 'Cash') : '',
            receiptRef: String(s.receiptRef || ''),
            totalValue: item.totalValue,
            notes: String(s.notes || ''),
            sourceKey: '',
            batchId: s.batchId || '',
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          rowsToAppend.push(donationToRow(created));
          saved.push(created);
          if (created.type === 'goods' && s.isCustomItem && created.itemName) {
            customSuggestions.push({
              name: created.itemName,
              category: created.category || 'General',
              fmv: created.unitFmv ?? 0,
            });
          }
        }
      }

      // Single bulk write for all newly appended rows
      if (rowsToAppend.length > 0) {
        const startRow = donationsSheet.getLastRow() + 1;
        donationsSheet
          .getRange(startRow, 1, rowsToAppend.length, rowsToAppend[0].length)
          .setValues(rowsToAppend);
      }

      // Delete rows in descending sheet row order so indices never shift
      deleteIndices.sort((a, b) => b - a);
      for (const idx of deleteIndices) {
        const deleted = rowToDonation(existingRows[idx]);
        receiptsToCheck.push(...collectRemovedDriveRefs(deleted.receiptRef, ''));
        deleteTableRow(donationsSheet, idx + 2);
        existingRows.splice(idx, 1);
      }

      for (const cs of customSuggestions) {
        recordCustomItemSuggestion(ss, cs.name, cs.category, cs.fmv, user.userId, nowIso);
      }

      const remainingRows = [...existingRows, ...rowsToAppend];
      trashUnreferencedDriveRefs(receiptsToCheck, remainingRows, user.userId, deps.drive);

      return { saved, deletedIds: safeDeleteIds };
    },
    10000,
    deps.getLock
  );
}

function recordCustomItemSuggestion(
  ss: ReturnType<typeof getActiveSpreadsheet>,
  itemName: string,
  category: string,
  observedFmv: number,
  userId: string,
  nowIso: string
): void {
  const sugSheet = ss.getSheetByName(TAB_NAMES.SUGGESTIONS);
  if (!sugSheet) return;
  const normalized = itemName.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized) return;

  const rows = readTableRows(sugSheet);
  for (let i = 0; i < rows.length; i++) {
    const sug = rowToSuggestion(rows[i]);
    if (sug.normalizedName === normalized) {
      if (sug.status !== 'pending') return;
      const updated: CatalogSuggestion = {
        ...sug,
        timesDonated: sug.timesDonated + 1,
      };
      updateTableRow(sugSheet, i + 2, suggestionToRow(updated));
      return;
    }
  }

  const high = round2(Math.max(observedFmv, 1));
  const medium = round2(high * 0.7);
  const created: CatalogSuggestion = {
    suggestionId: generateUuid(),
    normalizedName: normalized,
    itemName: sanitizeSheetCell(itemName),
    suggestedCategory: sanitizeSheetCell(category),
    suggestedHigh: high,
    suggestedMedium: medium,
    timesDonated: 1,
    status: 'pending',
    submittedBy: userId,
    createdAt: nowIso,
  };
  appendTableRow(sugSheet, suggestionToRow(created));
}

export function handleDonationDelete(
  token: string,
  donationId: string,
  deps: ApiDeps = {}
): { deleted: boolean } {
  const user = requireSession(token, deps);
  const ss = deps.ss ?? getActiveSpreadsheet();

  return withScriptLock(
    () => {
      ensureSchema(ss);
      const sheet = ss.getSheetByName(TAB_NAMES.DONATIONS)!;
      const rows = readTableRows(sheet);
      const idx = rows.findIndex((r) => String(r[0]) === donationId);
      if (idx === -1) {
        throw new Error('NOT_FOUND: Donation not found.');
      }
      const existing = rowToDonation(rows[idx]);
      if (existing.userId !== user.userId) {
        throw new Error('FORBIDDEN: You cannot delete another user’s donation.');
      }
      deleteTableRow(sheet, idx + 2);
      rows.splice(idx, 1);
      const removedRefs = collectRemovedDriveRefs(existing.receiptRef, '');
      trashUnreferencedDriveRefs(removedRefs, rows, user.userId, deps.drive);
      return { deleted: true };
    },
    10000,
    deps.getLock
  );
}

export function handleCharitySave(
  token: string,
  input: CharityInput,
  deps: ApiDeps = {}
): CharityRecord {
  const user = requireSession(token, deps);
  const validated = validateCharityInput(input);
  if (!validated.valid) {
    throw new Error(`VALIDATION_ERROR: ${validated.errors.join(' ')}`);
  }

  const ss = deps.ss ?? getActiveSpreadsheet();
  const nowIso = new Date((deps.nowMs ?? Date.now)()).toISOString();

  return withScriptLock(
    () => {
      ensureSchema(ss);
      const sheet = ss.getSheetByName(TAB_NAMES.CHARITIES)!;
      const rows = readTableRows(sheet);
      const s = validated.sanitized;

      if (s.charityId) {
        const idx = rows.findIndex((r) => String(r[0]) === s.charityId);
        if (idx === -1) throw new Error('NOT_FOUND: Charity not found.');
        const existing = rowToCharity(rows[idx]);
        if (existing.userId !== user.userId) {
          throw new Error('FORBIDDEN: You cannot edit another user’s charity.');
        }
        const updated: CharityRecord = {
          ...existing,
          name: s.name,
          address: s.address ?? '',
          ein: s.ein ?? '',
          defaultType: s.defaultType ?? existing.defaultType,
        };
        updateTableRow(sheet, idx + 2, charityToRow(updated));
        return updated;
      }

      const created: CharityRecord = {
        charityId: generateUuid(),
        userId: user.userId,
        name: s.name,
        address: s.address ?? '',
        ein: s.ein ?? '',
        defaultType: s.defaultType ?? 'both',
        archived: false,
        createdAt: nowIso,
      };
      appendTableRow(sheet, charityToRow(created));
      return created;
    },
    10000,
    deps.getLock
  );
}

export function handleCharityArchive(
  token: string,
  charityId: string,
  archived: boolean,
  deps: ApiDeps = {}
): CharityRecord {
  const user = requireSession(token, deps);
  const ss = deps.ss ?? getActiveSpreadsheet();

  return withScriptLock(
    () => {
      ensureSchema(ss);
      const sheet = ss.getSheetByName(TAB_NAMES.CHARITIES)!;
      const rows = readTableRows(sheet);
      const idx = rows.findIndex((r) => String(r[0]) === charityId);
      if (idx === -1) throw new Error('NOT_FOUND: Charity not found.');
      const existing = rowToCharity(rows[idx]);
      if (existing.userId !== user.userId) {
        throw new Error('FORBIDDEN: You cannot modify another user’s charity.');
      }
      const updated: CharityRecord = { ...existing, archived: Boolean(archived) };
      updateTableRow(sheet, idx + 2, charityToRow(updated));
      return updated;
    },
    10000,
    deps.getLock
  );
}

export function handleCharityLookupIrs(
  token: string,
  query: string,
  state?: string,
  deps: ApiDeps = {}
): IrsLookupResponse {
  requireSession(token, deps);
  return lookupIrsCharities(query, state, { http: deps.http, cache: deps.cache });
}

export function handleCharityGetIrsDetail(
  token: string,
  ein: string,
  deps: ApiDeps = {}
): { ok: boolean; detail?: IrsCharityDetail; fallbackMessage?: string } {
  requireSession(token, deps);
  return getIrsCharityDetail(ein, { http: deps.http, cache: deps.cache });
}

export function handleReceiptGeneratePdf(
  token: string,
  taxYear: number,
  deps: ApiDeps = {}
): PdfReceiptResult {
  const user = requireSession(token, deps);
  const data = getYearDataForUser(user.userId, taxYear, deps);
  const generatedDate = new Date((deps.nowMs ?? Date.now)()).toISOString().slice(0, 10);

  const html = buildAnnualReceiptHtml({
    taxYear: data.taxYear,
    donorName: user.displayName,
    donorEmail: user.email,
    generatedDate,
    charities: data.charities,
    donations: data.donations,
  });

  const render = deps.renderPdfBase64 ?? defaultRenderPdfBase64;
  const safeName = user.displayName.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_|_$/g, '') || 'Donor';
  return {
    filename: `CharityTrack_${data.taxYear}_${safeName}.pdf`,
    base64Pdf: render(html),
  };
}

export function handleReceiptUpload(
  token: string,
  input: ReceiptFileUploadInput,
  deps: ApiDeps = {}
): ReceiptFileUploadResult {
  const user = requireSession(token, deps);
  return uploadReceiptToDrive(user.userId, input, deps.drive);
}

export function handleReceiptGetFile(
  token: string,
  donationId: string,
  receiptIndex = 0,
  deps: ApiDeps = {}
): ReceiptFileDownloadResult {
  const user = requireSession(token, deps);
  const ss = deps.ss ?? getActiveSpreadsheet();
  const sheet = ss.getSheetByName(TAB_NAMES.DONATIONS);
  if (!sheet) throw new Error('NOT_FOUND: Donations tab not found.');
  const rows = readTableRows(sheet);
  const row = rows.find((r) => String(r[0]) === donationId);
  if (!row) throw new Error('NOT_FOUND: Donation not found.');
  const donation = rowToDonation(row);
  if (donation.userId !== user.userId) {
    throw new Error('FORBIDDEN: You cannot view another user’s receipt.');
  }
  const refs = parseReceiptRefs(donation.receiptRef);
  if (!Number.isInteger(receiptIndex) || receiptIndex < 0 || receiptIndex >= refs.length) {
    throw new Error('NOT_FOUND: Receipt not found on this donation.');
  }
  return downloadReceiptFromDrive(refs[receiptIndex].raw, user, deps.drive);
}

export function handleAdminSetSignupsEnabled(
  token: string,
  enabled: boolean,
  deps: ApiDeps = {}
): { allowSignups: boolean } {
  requireAdmin(token, deps);
  return { allowSignups: setAllowSignups(Boolean(enabled), deps.props) };
}

export function handleAdminListSuggestions(
  token: string,
  deps: ApiDeps = {}
): CatalogSuggestion[] {
  requireAdmin(token, deps);
  const ss = deps.ss ?? getActiveSpreadsheet();
  ensureSchema(ss);
  const sheet = ss.getSheetByName(TAB_NAMES.SUGGESTIONS)!;
  return readTableRows(sheet)
    .map(rowToSuggestion)
    .filter((s) => s.status === 'pending')
    .sort((a, b) => b.timesDonated - a.timesDonated);
}

export function handleAdminResolveSuggestion(
  token: string,
  suggestionId: string,
  action: 'promote' | 'dismiss',
  payload?: PromoteSuggestionPayload | null,
  deps: ApiDeps = {}
): { status: SuggestionStatus } {
  requireAdmin(token, deps);
  if (action !== 'promote' && action !== 'dismiss') {
    throw new Error('VALIDATION_ERROR: Action must be "promote" or "dismiss".');
  }
  const ss = deps.ss ?? getActiveSpreadsheet();
  const cfg = getAppConfig(deps.props, deps.getServiceUrl, deps.getLock);

  return withScriptLock(
    () => {
      ensureSchema(ss, cfg.adminEmail);
      const sugSheet = ss.getSheetByName(TAB_NAMES.SUGGESTIONS)!;
      const rows = readTableRows(sugSheet);
      const idx = rows.findIndex((r) => String(r[0]) === suggestionId);
      if (idx === -1) throw new Error('NOT_FOUND: Suggestion not found.');
      const existing = rowToSuggestion(rows[idx]);
      if (existing.status !== 'pending') {
        throw new Error(`VALIDATION_ERROR: Suggestion already ${existing.status}.`);
      }

      if (action === 'promote') {
        const vgSheet = ss.getSheetByName(TAB_NAMES.VALUATION_GUIDE);
        if (!vgSheet) throw new Error('NOT_FOUND: Valuation Guide tab not found.');

        const headerRange = vgSheet.getRange(1, 10, 1, 5).getValues()[0];
        if (!headerRange[0]) {
          vgSheet
            .getRange(1, 10, 1, 5)
            .setValues([
              ['Effective High', 'Effective Medium', 'Active', 'Last Updated', 'Display Category'],
            ]);
        } else if (!headerRange[4]) {
          vgSheet.getRange(1, 14, 1, 1).setValues([['Display Category']]);
        }

        const hasExplicitCategory = payload?.category !== undefined;
        const trimmedPayloadCategory =
          typeof payload?.category === 'string' ? payload.category.trim() : '';
        if (hasExplicitCategory && !trimmedPayloadCategory) {
          throw new Error('VALIDATION_ERROR: Category cannot be empty.');
        }
        const category = sanitizeSheetCell(
          trimmedPayloadCategory || (existing.suggestedCategory || '').trim() || 'General'
        );
        if (!category) {
          throw new Error('VALIDATION_ERROR: Category is required.');
        }

        const hasExplicitItemName = payload?.itemName !== undefined;
        const trimmedPayloadItem =
          typeof payload?.itemName === 'string' ? payload.itemName.trim() : '';
        if (hasExplicitItemName && !trimmedPayloadItem) {
          throw new Error('VALIDATION_ERROR: Item name cannot be empty.');
        }
        const itemName = sanitizeSheetCell(trimmedPayloadItem || (existing.itemName || '').trim());
        if (!itemName) {
          throw new Error('VALIDATION_ERROR: Item name is required.');
        }

        const rawSub1 = sanitizeSheetCell((payload?.sub1 || '').trim());
        const rawSub2 = rawSub1 ? sanitizeSheetCell((payload?.sub2 || '').trim()) : '';
        if (rawSub1 && rawSub1.toLowerCase() === category.toLowerCase()) {
          throw new Error('VALIDATION_ERROR: Subcategory 1 cannot repeat Category.');
        }
        if (rawSub2 && rawSub2.toLowerCase() === rawSub1.toLowerCase()) {
          throw new Error('VALIDATION_ERROR: Subcategory 2 cannot repeat Subcategory 1.');
        }

        const hasExplicitDisplayCategory = payload?.displayCategory !== undefined;
        const trimmedDisplayCategory =
          typeof payload?.displayCategory === 'string' ? payload.displayCategory.trim() : '';
        if (hasExplicitDisplayCategory && !trimmedDisplayCategory) {
          throw new Error('VALIDATION_ERROR: Display category cannot be empty.');
        }
        const displayCategory = sanitizeSheetCell(
          trimmedDisplayCategory || suggestDisplayCategory(category, rawSub1, rawSub2)
        );

        const rawHigh = Number(payload?.highValue ?? existing.suggestedHigh);
        const rawMedium = Number(payload?.mediumValue ?? existing.suggestedMedium);
        if (!Number.isFinite(rawHigh) || !Number.isFinite(rawMedium)) {
          throw new Error('VALIDATION_ERROR: Promoted High and Medium values must be positive numbers.');
        }
        const high = round2(rawHigh);
        const medium = round2(rawMedium);
        if (high < 0.01 || high > 100000 || medium < 0.01 || medium > 100000) {
          throw new Error('VALIDATION_ERROR: Promoted High and Medium values must be between $0.01 and $100,000.');
        }
        if (high < medium) {
          throw new Error('VALIDATION_ERROR: High FMV must be greater than or equal to Medium FMV.');
        }

        appendTableRow(vgSheet, [
          category,
          rawSub1,
          rawSub2,
          '',
          itemName,
          '',
          '',
          high,
          medium,
          high,
          medium,
          true,
          'promoted',
          displayCategory,
        ]);
        invalidateCatalogCache(deps.cache);
      }

      const nextStatus: SuggestionStatus = action === 'promote' ? 'promoted' : 'dismissed';
      updateTableRow(sugSheet, idx + 2, suggestionToRow({ ...existing, status: nextStatus }));
      return { status: nextStatus };
    },
    10000,
    deps.getLock
  );
}

export function handleAdminToggleCatalogItemActive(
  token: string,
  rowIndex: number,
  active: boolean,
  deps: ApiDeps = {}
): { rowIndex: number; active: boolean } {
  requireAdmin(token, deps);
  return withScriptLock(
    () => {
      setCatalogItemActive(rowIndex, Boolean(active), deps.ss, deps.cache);
      return { rowIndex, active: Boolean(active) };
    },
    10000,
    deps.getLock
  );
}

export function handleAdminReloadCatalogCache(
  token: string,
  deps: ApiDeps = {}
): { catalogHash: string; activeCount: number; totalCount: number } {
  requireAdmin(token, deps);
  const ss = deps.ss ?? getActiveSpreadsheet();
  invalidateCatalogCache(deps.cache);
  const allItems = getCatalogItems(true, ss, deps.cache);
  const activeCount = allItems.filter((i) => i.active).length;
  return {
    catalogHash: computeCatalogHash(allItems),
    activeCount,
    totalCount: allItems.length,
  };
}

export function handleAdminPreviewCpiRefresh(
  token: string,
  baseYear: number,
  targetYear: number,
  excludeCategories: string[] = [],
  manualPct?: number | null,
  deps: ApiDeps = {}
): CpiPreviewResult {
  requireAdmin(token, deps);
  return previewCpiRefresh(baseYear, targetYear, excludeCategories, manualPct, {
    http: deps.http,
    cache: deps.cache,
    ss: deps.ss,
    getLock: deps.getLock,
  });
}

export function handleAdminApplyCpiRefresh(
  token: string,
  items: CpiPreviewItem[],
  targetYear: number,
  deps: ApiDeps = {}
): { updatedCount: number } {
  requireAdmin(token, deps);
  return applyCpiRefresh(items, targetYear, {
    ss: deps.ss,
    cache: deps.cache,
    getLock: deps.getLock,
  });
}
