import { DEFAULT_ADMIN_EMAIL } from './config';

export interface SheetRangeLike {
  getValues(): unknown[][];
  setValues(values: unknown[][]): void;
}

export interface SheetLike {
  getName(): string;
  getLastRow(): number;
  getLastColumn(): number;
  getRange(row: number, col: number, numRows?: number, numCols?: number): SheetRangeLike;
  appendRow(row: unknown[]): void;
  deleteRow(rowPosition: number): void;
}

export interface SpreadsheetLike {
  getSheetByName(name: string): SheetLike | null;
  insertSheet(name: string): SheetLike;
}

export interface LockLike {
  waitLock(timeoutInMillis: number): void;
  releaseLock(): void;
}

export const TAB_NAMES = {
  USERS: 'Users',
  CHARITIES: 'Charities',
  DONATIONS: 'Donations',
  SUGGESTIONS: 'Catalog_Suggestions',
  VALUATION_GUIDE: 'Valuation Guide',
} as const;

export const TABLE_HEADERS: Record<string, string[]> = {
  [TAB_NAMES.USERS]: [
    'user_id',
    'email',
    'display_name',
    'role',
    'status',
    'token_version',
    'created_at',
    'last_login_at',
  ],
  [TAB_NAMES.CHARITIES]: [
    'charity_id',
    'user_id',
    'name',
    'address',
    'ein',
    'default_type',
    'archived',
    'created_at',
  ],
  [TAB_NAMES.DONATIONS]: [
    'donation_id',
    'user_id',
    'tax_year',
    'charity_id',
    'donation_date',
    'type',
    'item_name',
    'category',
    'quality',
    'quantity',
    'unit_fmv',
    'payment_type',
    'receipt_ref',
    'total_value',
    'notes',
    'source_key',
    'created_at',
    'updated_at',
    'batch_id',
  ],
  [TAB_NAMES.SUGGESTIONS]: [
    'suggestion_id',
    'normalized_name',
    'item_name',
    'suggested_category',
    'suggested_high',
    'suggested_medium',
    'times_donated',
    'status',
    'submitted_by',
    'created_at',
  ],
};

export function getActiveSpreadsheet(): SpreadsheetLike {
  return SpreadsheetApp.getActiveSpreadsheet() as unknown as SpreadsheetLike;
}

export function generateUuid(): string {
  if (typeof Utilities !== 'undefined' && Utilities.getUuid) {
    return Utilities.getUuid();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function withScriptLock<T>(
  fn: () => T,
  timeoutMs = 10000,
  getLock: () => LockLike = () => LockService.getScriptLock()
): T {
  const lock = getLock();
  try {
    lock.waitLock(timeoutMs);
  } catch {
    throw new Error('BUSY: Server is busy processing another update. Please try again.');
  }
  try {
    return fn();
  } finally {
    try {
      if (typeof SpreadsheetApp !== 'undefined' && SpreadsheetApp.flush) {
        SpreadsheetApp.flush();
      }
    } catch {
      // ignore in non-GAS test environment
    }
    lock.releaseLock();
  }
}

export function ensureSchema(
  ss: SpreadsheetLike = getActiveSpreadsheet(),
  adminEmail: string = DEFAULT_ADMIN_EMAIL,
  nowIso: string = new Date().toISOString()
): void {
  for (const [tabName, headers] of Object.entries(TABLE_HEADERS)) {
    let sheet = ss.getSheetByName(tabName);
    if (!sheet) {
      sheet = ss.insertSheet(tabName);
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    } else if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    } else {
      const existingHeaderRow = sheet.getRange(1, 1, 1, headers.length).getValues()[0] || [];
      let needsHeaderFix = false;
      const mergedHeaders = headers.map((expected, idx) => {
        const cur = String(existingHeaderRow[idx] ?? '').trim();
        if (!cur) {
          needsHeaderFix = true;
          return expected;
        }
        return existingHeaderRow[idx];
      });
      if (needsHeaderFix) {
        sheet.getRange(1, 1, 1, headers.length).setValues([mergedHeaders]);
      }
    }
  }

  // Seed admin user if Users tab has no rows for adminEmail
  const usersSheet = ss.getSheetByName(TAB_NAMES.USERS)!;
  const rows = readTableRows(usersSheet);
  const normalizedAdmin = adminEmail.trim().toLowerCase();
  const hasAdmin = rows.some((r) => String(r[1] || '').trim().toLowerCase() === normalizedAdmin);
  if (!hasAdmin) {
    usersSheet.appendRow([
      generateUuid(),
      normalizedAdmin,
      'Brian',
      'admin',
      'active',
      1,
      nowIso,
      nowIso,
    ]);
  }
}

export function readTableRows(sheet: SheetLike): unknown[][] {
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow <= 1 || lastCol === 0) return [];
  return sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
}

export function updateTableRow(sheet: SheetLike, rowIndex1Based: number, values: unknown[]): void {
  sheet.getRange(rowIndex1Based, 1, 1, values.length).setValues([values]);
}

export function appendTableRow(sheet: SheetLike, values: unknown[]): void {
  sheet.appendRow(values);
}

export function deleteTableRow(sheet: SheetLike, rowIndex1Based: number): void {
  sheet.deleteRow(rowIndex1Based);
}
