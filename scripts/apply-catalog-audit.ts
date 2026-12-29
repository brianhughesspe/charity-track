import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildRestructuredSheetRows,
  checkApplyReadiness,
  type CatalogAuditPlan,
} from '../src/shared/catalogAudit';
import { normalizeCatalogPath } from '../src/shared/catalogTree';
import type { CatalogItem } from '../src/shared/types';
import { round2, sanitizeSheetCell } from '../src/shared/validation';

const PRIMARY_SPREADSHEET_ID = '16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0';
const CHUNK_ROWS = 250;
const FORMULA_ERROR_PATTERN = /^#(?:REF!|NAME\?|ERROR!|VALUE!|N\/A|DIV\/0!|NUM!)$/i;

interface BatchOp {
  op: 'read' | 'write' | 'append' | 'clear';
  range: string;
  data?: unknown[][];
}

interface CliArgs {
  planPath?: string;
  backupTab: string;
  apply: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  const result: CliArgs = {
    backupTab: 'Valuation Guide Legacy',
    apply: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--plan' && argv[i + 1]) {
      result.planPath = argv[++i];
    } else if (arg === '--backup-tab' && argv[i + 1]) {
      result.backupTab = argv[++i];
    } else if (arg === '--apply') {
      result.apply = true;
    }
  }
  return result;
}

function readSheetJson(range: string, valueRenderOption?: 'FORMULA'): unknown[][] {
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

function listSheetNames(): string[] {
  const out = execFileSync(
    'gsheets',
    ['readonly', 'list-sheets', PRIMARY_SPREADSHEET_ID, '--json'],
    { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  );
  const parsed = JSON.parse(out) as Array<{ title?: string; Title?: string }>;
  return parsed.map((entry) => String(entry.title ?? entry.Title ?? '').trim()).filter(Boolean);
}

function executeBatch(ops: BatchOp[]): void {
  if (ops.length === 0) return;
  const tmpFile = path.join(os.tmpdir(), `charity-track-catalog-apply-${Date.now()}.json`);
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(ops, null, 2), 'utf8');
    execFileSync('gsheets', ['mutate', 'batch', PRIMARY_SPREADSHEET_ID, '-f', tmpFile], {
      stdio: 'inherit',
    });
  } finally {
    if (fs.existsSync(tmpFile)) {
      fs.unlinkSync(tmpFile);
    }
  }
}

function writeRowsChunked(sheetTitle: string, rows: unknown[][], endCol: string): void {
  const quoted = `'${sheetTitle.replace(/'/g, "''")}'`;
  for (let start = 0; start < rows.length; start += CHUNK_ROWS) {
    const chunk = rows.slice(start, start + CHUNK_ROWS);
    const startRow = start + 1;
    const endRow = start + chunk.length;
    executeBatch([
      {
        op: 'write',
        range: `${quoted}!A${startRow}:${endCol}${endRow}`,
        data: chunk,
      },
    ]);
  }
}

function parseNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  const cleaned = String(raw ?? '').replace(/[$,\s]/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function buildCatalogItems(rows: unknown[][]): CatalogItem[] {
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

function padRow(row: unknown[], width: number): unknown[] {
  const padded = row.slice(0, width);
  while (padded.length < width) padded.push('');
  return padded;
}

function applyRestructure(
  liveItems: CatalogItem[],
  plan: CatalogAuditPlan,
  backupTab: string,
  tag: string
): void {
  console.log('\nStep 1/4: Reading raw Valuation Guide formulas for legacy snapshot...');
  const rawOriginalRows = readSheetJson("'Valuation Guide'!A1:N", 'FORMULA');
  const maxWidth = rawOriginalRows.reduce((m, r) => Math.max(m, r.length), 13);
  const endColBackup = maxWidth >= 14 ? 'N' : 'M';
  const normalizedBackupRows = rawOriginalRows.map((r) => padRow(r, maxWidth));

  console.log(`Step 2/4: Creating read-only snapshot tab "${backupTab}" (${normalizedBackupRows.length} rows)...`);
  execFileSync('gsheets', ['mutate', 'add-sheet', PRIMARY_SPREADSHEET_ID, '--title', backupTab], {
    stdio: 'inherit',
  });
  writeRowsChunked(backupTab, normalizedBackupRows, endColBackup);

  const quotedBackup = `'${backupTab.replace(/'/g, "''")}'`;
  const backupVerify = readSheetJson(`${quotedBackup}!A1:A`);
  if (backupVerify.length !== normalizedBackupRows.length) {
    throw new Error(
      `ABORTED BEFORE MUTATING VALUATION GUIDE: Backup tab "${backupTab}" read back ${backupVerify.length} rows, expected ${normalizedBackupRows.length}.`
    );
  }
  console.log(`  Verified backup tab "${backupTab}" (${backupVerify.length} rows intact).`);

  console.log('Step 3/4: Writing restructured Valuation Guide (A1:N)...');
  const newRows = buildRestructuredSheetRows(liveItems, plan, tag);
  writeRowsChunked('Valuation Guide', newRows, 'N');

  if (rawOriginalRows.length > newRows.length) {
    const clearRange = `'Valuation Guide'!A${newRows.length + 1}:N${rawOriginalRows.length}`;
    console.log(`  Clearing trailing legacy rows (${clearRange})...`);
    execFileSync('gsheets', ['mutate', 'clear', PRIMARY_SPREADSHEET_ID, clearRange], {
      stdio: 'inherit',
    });
  }

  console.log('Step 4/4: Running post-write verification readback...');
  const verifyRows = readSheetJson("'Valuation Guide'!A1:N");
  if (verifyRows.length !== newRows.length) {
    throw new Error(
      `Post-write row count mismatch: expected ${newRows.length} rows, read back ${verifyRows.length}.`
    );
  }
  const headerN = String((verifyRows[0] ?? [])[13] ?? '').trim();
  if (headerN !== 'Display Category') {
    throw new Error(`Post-write header check failed: expected N1="Display Category", got "${headerN}".`);
  }

  const formulaErrors: string[] = [];
  for (let i = 1; i < verifyRows.length; i++) {
    const r = verifyRows[i] ?? [];
    const effH = r[9];
    const effM = r[10];
    if (typeof effH === 'string' && FORMULA_ERROR_PATTERN.test(effH.trim())) {
      formulaErrors.push(`Row ${i + 1} Effective High: ${effH}`);
    } else if (parseNumber(effH) === null || (parseNumber(effH) ?? 0) <= 0) {
      formulaErrors.push(`Row ${i + 1} Effective High invalid: ${String(effH)}`);
    }
    if (typeof effM === 'string' && FORMULA_ERROR_PATTERN.test(effM.trim())) {
      formulaErrors.push(`Row ${i + 1} Effective Medium: ${effM}`);
    } else if (parseNumber(effM) === null || (parseNumber(effM) ?? 0) <= 0) {
      formulaErrors.push(`Row ${i + 1} Effective Medium invalid: ${String(effM)}`);
    }
  }
  if (formulaErrors.length > 0) {
    throw new Error(
      `Post-write formula check found ${formulaErrors.length} error(s): ${formulaErrors.slice(0, 5).join('; ')}`
    );
  }

  console.log(
    `\nSUCCESS: Valuation Guide restructured to ${newRows.length - 1} active items (${tag}), zero formula errors, full legacy snapshot in "${backupTab}".`
  );
  console.log('Next step: Click "Reload Guide from Sheet" in the Admin Panel to refresh the live cache immediately.');
}

function applyAnnual(
  liveItems: CatalogItem[],
  liveRowCount: number,
  plan: CatalogAuditPlan,
  tag: string
): void {
  const sourceByRow = new Map<number, CatalogItem>();
  for (const it of liveItems) sourceByRow.set(it.rowIndex, it);

  const ops: BatchOp[] = [];
  const appendRows: unknown[][] = [];
  let retiredCount = 0;
  let updatedCount = 0;

  // Ensure Col N header exists
  ops.push({
    op: 'write',
    range: "'Valuation Guide'!N1",
    data: [['Display Category']],
  });

  for (const act of plan.actions) {
    if (act.action === 'retire') {
      ops.push({
        op: 'write',
        range: `'Valuation Guide'!L${act.sourceRowIndex}:M${act.sourceRowIndex}`,
        data: [[false, tag]],
      });
      retiredCount++;
    } else if (act.action === 'keep') {
      const r = act.sourceRowIndex;
      const src = sourceByRow.get(r);
      const auditedHigh = round2(act.highValue);
      const auditedMed = round2(act.mediumValue);
      ops.push({
        op: 'write',
        range: `'Valuation Guide'!A${r}:E${r}`,
        data: [
          [
            sanitizeSheetCell(act.category.trim()),
            sanitizeSheetCell(act.sub1.trim()),
            sanitizeSheetCell(act.sub2.trim()),
            '',
            sanitizeSheetCell(act.item.trim()),
          ],
        ],
      });
      if (
        src &&
        ((src.highValue !== null && round2(src.highValue) > auditedHigh) ||
          (src.mediumValue !== null && round2(src.mediumValue) > auditedMed))
      ) {
        ops.push({
          op: 'write',
          range: `'Valuation Guide'!F${r}:G${r}`,
          data: [['', '']],
        });
      }
      ops.push({
        op: 'write',
        range: `'Valuation Guide'!H${r}:I${r}`,
        data: [[auditedHigh, auditedMed]],
      });
      ops.push({
        op: 'write',
        range: `'Valuation Guide'!M${r}:N${r}`,
        data: [[tag, sanitizeSheetCell(act.displayCategory.trim())]],
      });
      updatedCount++;
    } else if (act.action === 'add') {
      const r = liveRowCount + 1 + appendRows.length;
      const auditedHigh = round2(act.highValue);
      const auditedMed = round2(act.mediumValue);
      appendRows.push([
        sanitizeSheetCell(act.category.trim()),
        sanitizeSheetCell(act.sub1.trim()),
        sanitizeSheetCell(act.sub2.trim()),
        '',
        sanitizeSheetCell(act.item.trim()),
        '',
        '',
        auditedHigh,
        auditedMed,
        `=IF(AND(F${r}="",H${r}=""),"",MAX(F${r},H${r}))`,
        `=IF(AND(G${r}="",I${r}=""),"",MAX(G${r},I${r}))`,
        true,
        tag,
        sanitizeSheetCell(act.displayCategory.trim()),
      ]);
    } else if (act.action === 'merge') {
      throw new Error(
        'merge actions are only supported in --mode restructure (annual mode performs targeted in-place updates).'
      );
    }
  }

  for (let i = 0; i < ops.length; i += 100) {
    executeBatch(ops.slice(i, i + 100));
  }
  if (appendRows.length > 0) {
    const startRow = liveRowCount + 1;
    const endRow = liveRowCount + appendRows.length;
    executeBatch([
      {
        op: 'write',
        range: `'Valuation Guide'!A${startRow}:N${endRow}`,
        data: appendRows,
      },
    ]);
  }

  console.log(
    `\nSUCCESS: Applied annual catalog updates (${tag}): updated=${updatedCount}, retired=${retiredCount}, added=${appendRows.length}.`
  );
  console.log('Next step: Click "Reload Guide from Sheet" in the Admin Panel to refresh the live cache immediately.');
}

function main(): void {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.planPath) {
    console.error('Usage: npm run apply:catalog -- --plan diffs/<file>.json [--backup-tab "<name>"] [--apply]');
    process.exit(1);
  }
  const resolved = path.resolve(process.cwd(), args.planPath);
  if (!fs.existsSync(resolved)) {
    console.error(`Error: Plan file not found: ${resolved}`);
    process.exit(1);
  }

  const plan = JSON.parse(fs.readFileSync(resolved, 'utf8')) as CatalogAuditPlan;
  console.log('Reading live Valuation Guide and sheet list...');
  const liveRows = readSheetJson("'Valuation Guide'!A1:N");
  const liveItems = buildCatalogItems(liveRows);
  const existingSheets = listSheetNames();

  const readiness = checkApplyReadiness(liveItems, plan, existingSheets, args.backupTab);
  const { stats } = readiness.validation;

  console.log('\n=== Apply Catalog Audit Preflight ===');
  console.log(`Mode             : ${plan.mode}`);
  console.log(`Live rows        : ${stats.sourceTotalCount} (${stats.sourceActiveCount} active)`);
  console.log(`Resulting active : ${stats.resultingActiveCount}`);
  console.log(
    `Actions          : keep=${stats.keptCount}, merge=${stats.mergedActionCount} (${stats.mergedSourceCount} src), retire=${stats.retiredCount}, add=${stats.addedCount}`
  );
  if (plan.mode === 'restructure') {
    console.log(`Backup tab       : ${args.backupTab}`);
  }

  if (!readiness.ok) {
    console.error('\nBLOCKED — refusing to mutate Google Sheet:');
    for (const blocker of readiness.blockers) {
      console.error(`  - ${blocker}`);
    }
    process.exit(1);
  }

  if (!args.apply) {
    console.log('\nDRY RUN PASSED — zero changes written to Google Sheets.');
    console.log('Re-run with --apply to execute.');
    return;
  }

  const tag = `audit-${new Date().toISOString().slice(0, 10)}`;
  if (plan.mode === 'restructure') {
    applyRestructure(liveItems, plan, args.backupTab, tag);
  } else {
    applyAnnual(liveItems, liveRows.length, plan, tag);
  }
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
