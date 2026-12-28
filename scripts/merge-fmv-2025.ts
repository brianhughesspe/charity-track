import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { matchFmvGuides, type FmvMatchEntry } from '../src/shared/fmvMatcher';

const PRIMARY_SPREADSHEET_ID = '16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0';
const GUIDE_2025_SPREADSHEET_ID = '1kYXYvYhDOg_UWzgy-QVq5aNtPVBaE2wA20aJ9vqkcoo';

interface BatchOp {
  op: 'read' | 'write' | 'append' | 'clear';
  range: string;
  data?: unknown[][];
}

function readSheetJson(spreadsheetId: string, range: string): unknown[][] {
  const out = execFileSync(
    'gsheets',
    ['readonly', 'read', spreadsheetId, range, '--json'],
    { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 }
  );
  return JSON.parse(out) as unknown[][];
}

function executeBatch(spreadsheetId: string, ops: BatchOp[]): void {
  if (ops.length === 0) return;
  const tmpFile = path.join(os.tmpdir(), `charity-track-fmv-${Date.now()}.json`);
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(ops, null, 2), 'utf8');
    execFileSync('gsheets', ['mutate', 'batch', spreadsheetId, '-f', tmpFile], {
      stdio: 'inherit',
    });
  } finally {
    if (fs.existsSync(tmpFile)) {
      fs.unlinkSync(tmpFile);
    }
  }
}

function buildContiguousMatchedOps(matched: FmvMatchEntry[]): BatchOp[] {
  if (matched.length === 0) return [];
  const sorted = [...matched].sort((a, b) => a.rowIndex - b.rowIndex);
  const ops: BatchOp[] = [];

  let blockStart = sorted[0].rowIndex;
  let blockRows: unknown[][] = [[sorted[0].high2025, sorted[0].medium2025]];

  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (curr.rowIndex === prev.rowIndex + 1) {
      blockRows.push([curr.high2025, curr.medium2025]);
    } else {
      const blockEnd = blockStart + blockRows.length - 1;
      ops.push({
        op: 'write',
        range: `'Valuation Guide'!H${blockStart}:I${blockEnd}`,
        data: blockRows,
      });
      blockStart = curr.rowIndex;
      blockRows = [[curr.high2025, curr.medium2025]];
    }
  }

  const blockEnd = blockStart + blockRows.length - 1;
  ops.push({
    op: 'write',
    range: `'Valuation Guide'!H${blockStart}:I${blockEnd}`,
    data: blockRows,
  });

  return ops;
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const apply = args.has('--apply');
  const noAppendNew = args.has('--no-append-new');

  console.log('Reading Valuation Guide and Itsdeductible_fmv_guide...');
  const valuationRows = readSheetJson(PRIMARY_SPREADSHEET_ID, "'Valuation Guide'!A1:M");
  const guide2025Rows = readSheetJson(GUIDE_2025_SPREADSHEET_ID, "'Itsdeductible_fmv_guide'!A1:K");

  const result = matchFmvGuides(valuationRows, guide2025Rows);
  const exactCount = result.matched.filter((m) => m.confidence === 'exact').length;
  const tokenCount = result.matched.filter((m) => m.confidence === 'token').length;

  const unmatchedDetails = result.unmatchedValuation.map((rowIndex) => {
    const row = valuationRows[rowIndex - 1] ?? [];
    return {
      rowIndex,
      category: String(row[0] ?? ''),
      sub1: String(row[1] ?? ''),
      sub2: String(row[2] ?? ''),
      item: String(row[4] ?? ''),
    };
  });

  const report = {
    generatedAt: new Date().toISOString(),
    summary: {
      totalValuationRows: Math.max(0, valuationRows.length - 1),
      totalGuide2025Rows: Math.max(0, guide2025Rows.length - 1),
      matchedTotal: result.matched.length,
      exactMatches: exactCount,
      tokenMatches: tokenCount,
      unmatchedValuationCount: result.unmatchedValuation.length,
      netNew2025Count: result.netNew2025.length,
    },
    matched: result.matched,
    unmatchedValuation: unmatchedDetails,
    netNew2025: result.netNew2025,
  };

  const diffsDir = path.resolve(process.cwd(), 'diffs');
  fs.mkdirSync(diffsDir, { recursive: true });
  const reportPath = path.join(diffsDir, 'fmv-2025-report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n=== 2025 FMV Merge Summary ===');
  console.log(`Valuation Guide rows : ${report.summary.totalValuationRows}`);
  console.log(`2025 Guide rows      : ${report.summary.totalGuide2025Rows}`);
  console.log(`Matched total        : ${report.summary.matchedTotal} (${exactCount} exact, ${tokenCount} token)`);
  console.log(`Unmatched valuation  : ${report.summary.unmatchedValuationCount}`);
  console.log(`Net-new 2025 items   : ${report.summary.netNew2025Count}`);
  console.log(`Report written to    : ${reportPath}`);

  if (!apply) {
    console.log('\nDry-run complete. Review diffs/fmv-2025-report.json and re-run with --apply to write to Google Sheets.');
    return;
  }

  const force = args.has('--force');
  const matchedSet = new Set(result.matched.map((m) => m.rowIndex));
  const ops: BatchOp[] = [
    {
      op: 'write',
      range: "'Valuation Guide'!J1:M1",
      data: [['Effective High', 'Effective Medium', 'Active', 'Last Updated']],
    },
    ...buildContiguousMatchedOps(result.matched),
  ];

  // Populate Effective High/Medium formulas, Active, Last Updated for existing rows
  // (Preserve prior static cpi-*/ai-comp-* values unless --force is passed)
  const jmRows: unknown[][] = [];
  const existingKeys = new Set<string>();
  for (let i = 1; i < valuationRows.length; i++) {
    const r = i + 1;
    const existingRow = valuationRows[i] ?? [];
    const key = [existingRow[0], existingRow[1], existingRow[2], existingRow[3], existingRow[4]]
      .map((v) => String(v ?? '').trim().toLowerCase())
      .join('|');
    existingKeys.add(key);

    const existingActive = String(existingRow[11] ?? '').trim().toUpperCase();
    const active = existingActive === 'FALSE' ? false : true;
    const prevTag = String(existingRow[12] ?? '').trim();
    const isProtectedUpdate = !force && /^(cpi-|ai-comp-)/i.test(prevTag);

    if (isProtectedUpdate) {
      jmRows.push([existingRow[9] ?? '', existingRow[10] ?? '', active, prevTag]);
    } else {
      const lastUpdated = matchedSet.has(r) ? '2025-merge' : prevTag;
      jmRows.push([
        `=IF(AND(F${r}="",H${r}=""),"",MAX(F${r},H${r}))`,
        `=IF(AND(G${r}="",I${r}=""),"",MAX(G${r},I${r}))`,
        active,
        lastUpdated,
      ]);
    }
  }

  if (jmRows.length > 0) {
    ops.push({
      op: 'write',
      range: `'Valuation Guide'!J2:M${valuationRows.length}`,
      data: jmRows,
    });
  }

  const sanitizeCell = (v: string) => {
    const t = String(v ?? '').trim();
    return /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
  };

  const dedupedNew = result.netNew2025.filter((item) => {
    const key = [item.category, item.sub1, item.sub2, item.sub3, item.item]
      .map((v) => String(v ?? '').trim().toLowerCase())
      .join('|');
    return !existingKeys.has(key);
  });

  if (!noAppendNew && dedupedNew.length > 0) {
    const startRow = valuationRows.length + 1;
    const endRow = startRow + dedupedNew.length - 1;
    const appendRows = dedupedNew.map((item, idx) => {
      const r = startRow + idx;
      return [
        sanitizeCell(item.category),
        sanitizeCell(item.sub1),
        sanitizeCell(item.sub2),
        sanitizeCell(item.sub3),
        sanitizeCell(item.item),
        '',
        '',
        item.high2025,
        item.medium2025,
        `=IF(AND(F${r}="",H${r}=""),"",MAX(F${r},H${r}))`,
        `=IF(AND(G${r}="",I${r}=""),"",MAX(G${r},I${r}))`,
        true,
        '2025-merge',
      ];
    });
    ops.push({
      op: 'write',
      range: `'Valuation Guide'!A${startRow}:M${endRow}`,
      data: appendRows,
    });
  }

  console.log(`\nApplying ${ops.length} batch operation(s) to Valuation Guide...`);
  executeBatch(PRIMARY_SPREADSHEET_ID, ops);
  console.log('2025 FMV merge applied successfully.');
}

main();
