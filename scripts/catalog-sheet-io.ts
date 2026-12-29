import { execFileSync } from 'node:child_process';
import { normalizeCatalogPath } from '../src/shared/catalogTree';
import type { CatalogItem } from '../src/shared/types';

export const PRIMARY_SPREADSHEET_ID = '16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0';

export function readSheetJson(range: string, valueRenderOption?: 'FORMULA'): unknown[][] {
  const cmdArgs = ['readonly', 'read', PRIMARY_SPREADSHEET_ID, range, '--json'];
  if (valueRenderOption) {
    cmdArgs.push('--value-render-option', valueRenderOption);
  }
  const out = execFileSync('gsheets', cmdArgs, {
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  });
  return JSON.parse(out) as unknown[][];
}

export interface SheetSummary {
  id: number;
  title: string;
}

export function listSheets(): SheetSummary[] {
  const out = execFileSync(
    'gsheets',
    ['readonly', 'list-sheets', PRIMARY_SPREADSHEET_ID, '--json'],
    { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  );
  const parsed = JSON.parse(out) as Array<{ id?: number; ID?: number; title?: string; Title?: string }>;
  return parsed
    .map((entry) => ({
      id: Number(entry.id ?? entry.ID),
      title: String(entry.title ?? entry.Title ?? '').trim(),
    }))
    .filter((entry) => Number.isFinite(entry.id) && entry.title.length > 0);
}

export function parseNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  const cleaned = String(raw ?? '').replace(/[$,\s]/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function buildCatalogItems(rows: unknown[][]): CatalogItem[] {
  const items: CatalogItem[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const category = String(row[0] ?? '').trim();
    const sub1 = String(row[1] ?? '').trim();
    const sub2 = String(row[2] ?? '').trim();
    const sub3 = String(row[3] ?? '').trim();
    const item = String(row[4] ?? '').trim();
    if (!category && !item) continue;

    const highValue = parseNumber(row[5]);
    const mediumValue = parseNumber(row[6]);
    const high2025 = parseNumber(row[7]);
    const medium2025 = parseNumber(row[8]);
    const effectiveHigh = parseNumber(row[9]) ?? Math.max(highValue ?? 0, high2025 ?? 0);
    const effectiveMedium = parseNumber(row[10]) ?? Math.max(mediumValue ?? 0, medium2025 ?? 0);
    const activeRaw = String(row[11] ?? '').trim().toUpperCase();
    const active = activeRaw === 'FALSE' ? false : true;
    const lastUpdated = String(row[12] ?? '').trim();
    const displayCategory = String(row[13] ?? '').trim();

    items.push({
      rowIndex: i + 1,
      category,
      sub1,
      sub2,
      sub3,
      path: normalizeCatalogPath(category, sub1, sub2, sub3),
      displayCategory,
      item,
      highValue,
      mediumValue,
      high2025,
      medium2025,
      effectiveHigh,
      effectiveMedium,
      active,
      lastUpdated,
    });
  }
  return items;
}
