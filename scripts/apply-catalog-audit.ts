import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildRestructuredSheetRows,
  checkApplyReadiness,
  type CatalogAuditPlan,
} from '../src/shared/catalogAudit';
import type { CatalogItem } from '../src/shared/types';
import { round2, sanitizeSheetCell } from '../src/shared/validation';
import {
  buildCatalogItems,
  listSheets,
  parseNumber,
  PRIMARY_SPREADSHEET_ID,
  readSheetJson,
} from './catalog-sheet-io';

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

function ensureSheetGridSize(sheetTitle: string, minRows: number, minCols: number): void {
  const sheets = listSheets();
  const target = sheets.find((s) => s.title.toLowerCase() === sheetTitle.trim().toLowerCase());
  if (!target) {
    throw new Error(`Sheet "${sheetTitle}" not found when expanding grid size.`);
  }
  const tmpFile = path.join(os.tmpdir(), `charity-track-grid-${Date.now()}.json`);
  const payload = {
    requests: [
      {
        updateSheetProperties: {
          properties: {
            sheetId: target.id,
            gridProperties: {
              rowCount: minRows,
              columnCount: Math.max(26, minCols),
            },
          },
          fields: 'gridProperties.rowCount,gridProperties.columnCount',
        },
      },
    ],
  };
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), 'utf8');
    execFileSync('gsheets', ['mutate', 'raw-batch', PRIMARY_SPREADSHEET_ID, '-f', tmpFile], {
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

function padRow(row: unknown[], width: number): unknown[] {
  const padded = row.slice(0, width);
  while (padded.length < width) padded.push('');
  return padded;
}

function trimCell(val: unknown): string {
  return String(val ?? '').trim();
}

function verifyEvaluatedFmvRows(
  rows: unknown[][],
  expectedByRowIndex: Map<number, { high: number; medium: number }>
): void {
  const formulaErrors: string[] = [];
  for (const [rowIdx, expected] of expectedByRowIndex.entries()) {
    const r = rows[rowIdx - 1] ?? [];
    const effH = r[9];
    const effM = r[10];
    if (typeof effH === 'string' && FORMULA_ERROR_PATTERN.test(effH.trim())) {
      formulaErrors.push(`Row ${rowIdx} Effective High: ${effH}`);
    } else {
      const parsedH = parseNumber(effH);
      if (parsedH === null || round2(parsedH) !== round2(expected.high)) {
        formulaErrors.push(
          `Row ${rowIdx} Effective High mismatch: expected ${expected.high}, got ${String(effH)}`
        );
      }
    }
    if (typeof effM === 'string' && FORMULA_ERROR_PATTERN.test(effM.trim())) {
      formulaErrors.push(`Row ${rowIdx} Effective Medium: ${effM}`);
    } else {
      const parsedM = parseNumber(effM);
      if (parsedM === null || round2(parsedM) !== round2(expected.medium)) {
        formulaErrors.push(
          `Row ${rowIdx} Effective Medium mismatch: expected ${expected.medium}, got ${String(effM)}`
        );
      }
    }
  }
  if (formulaErrors.length > 0) {
    throw new Error(
      `Post-write formula/FMV check found ${formulaErrors.length} error(s): ${formulaErrors
        .slice(0, 5)
        .join('; ')}`
    );
  }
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

  console.log(
    `Step 2/4: Creating read-only snapshot tab "${backupTab}" (${normalizedBackupRows.length} rows)...`
  );
  execFileSync('gsheets', ['mutate', 'add-sheet', PRIMARY_SPREADSHEET_ID, '--title', backupTab], {
    stdio: 'inherit',
  });
  ensureSheetGridSize(backupTab, Math.max(1000, normalizedBackupRows.length), Math.max(26, maxWidth));
  writeRowsChunked(backupTab, normalizedBackupRows, endColBackup);

  const quotedBackup = `'${backupTab.replace(/'/g, "''")}'`;
  const backupVerify = readSheetJson(`${quotedBackup}!A1:${endColBackup}`);
  if (backupVerify.length !== normalizedBackupRows.length) {
    throw new Error(
      `ABORTED BEFORE MUTATING VALUATION GUIDE: Backup tab "${backupTab}" read back ${backupVerify.length} rows, expected ${normalizedBackupRows.length}.`
    );
  }
  console.log(`  Verified backup tab "${backupTab}" (${backupVerify.length} rows intact).`);

  console.log('Step 3/4: Writing restructured Valuation Guide (A1:N)...');
  const newRows = buildRestructuredSheetRows(liveItems, plan, tag);
  ensureSheetGridSize(
    'Valuation Guide',
    Math.max(rawOriginalRows.length, newRows.length),
    Math.max(14, maxWidth)
  );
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
    throw new Error(
      `Post-write header check failed: expected N1="Display Category", got "${headerN}".`
    );
  }

  const expectedByRow = new Map<number, { high: number; medium: number }>();
  for (let i = 1; i < newRows.length; i++) {
    expectedByRow.set(i + 1, {
      high: Number(newRows[i][7]),
      medium: Number(newRows[i][8]),
    });
  }
  verifyEvaluatedFmvRows(verifyRows, expectedByRow);

  console.log(
    `\nSUCCESS: Valuation Guide restructured to ${newRows.length - 1} active items (${tag}), exact FMV & formula readback verified, full legacy snapshot in "${backupTab}".`
  );
  console.log(
    'Next step: Click "Reload Guide from Sheet" in the Admin Panel to refresh the live cache immediately.'
  );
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
  const expectedByRow = new Map<number, { high: number; medium: number }>();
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
            sanitizeSheetCell(trimCell(act.category)),
            sanitizeSheetCell(trimCell(act.sub1)),
            sanitizeSheetCell(trimCell(act.sub2)),
            '',
            sanitizeSheetCell(trimCell(act.item)),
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
        range: `'Valuation Guide'!H${r}:K${r}`,
        data: [
          [
            auditedHigh,
            auditedMed,
            `=IF(AND(F${r}="",H${r}=""),"",MAX(F${r},H${r}))`,
            `=IF(AND(G${r}="",I${r}=""),"",MAX(G${r},I${r}))`,
          ],
        ],
      });
      ops.push({
        op: 'write',
        range: `'Valuation Guide'!M${r}:N${r}`,
        data: [[tag, sanitizeSheetCell(trimCell(act.displayCategory))]],
      });
      expectedByRow.set(r, { high: auditedHigh, medium: auditedMed });
      updatedCount++;
    } else if (act.action === 'add') {
      const r = liveRowCount + 1 + appendRows.length;
      const auditedHigh = round2(act.highValue);
      const auditedMed = round2(act.mediumValue);
      appendRows.push([
        sanitizeSheetCell(trimCell(act.category)),
        sanitizeSheetCell(trimCell(act.sub1)),
        sanitizeSheetCell(trimCell(act.sub2)),
        '',
        sanitizeSheetCell(trimCell(act.item)),
        '',
        '',
        auditedHigh,
        auditedMed,
        `=IF(AND(F${r}="",H${r}=""),"",MAX(F${r},H${r}))`,
        `=IF(AND(G${r}="",I${r}=""),"",MAX(G${r},I${r}))`,
        true,
        tag,
        sanitizeSheetCell(trimCell(act.displayCategory)),
      ]);
      expectedByRow.set(r, { high: auditedHigh, medium: auditedMed });
    } else if (act.action === 'merge') {
      throw new Error(
        'merge actions are only supported in --mode restructure (annual mode performs targeted in-place updates).'
      );
    }
  }

  // Expand grid to cover Col N and any newly appended rows before writing
  ensureSheetGridSize('Valuation Guide', Math.max(liveRowCount + appendRows.length, 1000), 14);

  for (let i = 0; i < ops.length; i += 100) {
    executeBatch(ops.slice(i, i + 100));
  }
  if (appendRows.length > 0) {
    for (let start = 0; start < appendRows.length; start += CHUNK_ROWS) {
      const chunk = appendRows.slice(start, start + CHUNK_ROWS);
      const startRow = liveRowCount + 1 + start;
      const endRow = startRow + chunk.length - 1;
      executeBatch([
        {
          op: 'write',
          range: `'Valuation Guide'!A${startRow}:N${endRow}`,
          data: chunk,
        },
      ]);
    }
  }

  if (expectedByRow.size > 0) {
    const verifyRows = readSheetJson("'Valuation Guide'!A1:N");
    verifyEvaluatedFmvRows(verifyRows, expectedByRow);
  }

  console.log(
    `\nSUCCESS: Applied annual catalog updates (${tag}): updated=${updatedCount}, retired=${retiredCount}, added=${appendRows.length}.`
  );
  console.log(
    'Next step: Click "Reload Guide from Sheet" in the Admin Panel to refresh the live cache immediately.'
  );
}

function main(): void {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.planPath) {
    console.error(
      'Usage: npm run apply:catalog -- --plan diffs/<file>.json [--backup-tab "<name>"] [--apply]'
    );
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
  const existingSheets = listSheets().map((s) => s.title);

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
