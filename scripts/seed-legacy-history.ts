import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseLegacyYearSheet } from '../src/shared/legacyParser';
import type { CharityDefaultType } from '../src/shared/types';

const PRIMARY_SPREADSHEET_ID = '16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0';
const LEGACY_TABS = ['2022', '2023', '2025', '2026'] as const;
const ADMIN_EMAIL = 'brian.hughesspe@gmail.com';
const ADMIN_DISPLAY_NAME = 'Brian Hughes';

const TAB_HEADERS: Record<string, string[]> = {
  Users: [
    'user_id',
    'email',
    'display_name',
    'role',
    'status',
    'token_version',
    'created_at',
    'last_login_at',
  ],
  Charities: [
    'charity_id',
    'user_id',
    'name',
    'address',
    'ein',
    'default_type',
    'archived',
    'created_at',
  ],
  Donations: [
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
  ],
  Catalog_Suggestions: [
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

interface SheetMeta {
  id: number;
  title: string;
}

interface BatchOp {
  op: 'read' | 'write' | 'append' | 'clear';
  range: string;
  data?: unknown[][];
}

function readSheetJson(range: string): unknown[][] {
  const out = execFileSync(
    'gsheets',
    ['readonly', 'read', PRIMARY_SPREADSHEET_ID, range, '--json'],
    { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 }
  );
  return JSON.parse(out) as unknown[][];
}

function listSheets(): SheetMeta[] {
  const out = execFileSync(
    'gsheets',
    ['readonly', 'list-sheets', PRIMARY_SPREADSHEET_ID, '--json'],
    { encoding: 'utf8' }
  );
  return JSON.parse(out) as SheetMeta[];
}

function executeBatch(ops: BatchOp[]): void {
  if (ops.length === 0) return;
  const tmpFile = path.join(os.tmpdir(), `charity-track-seed-${Date.now()}.json`);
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

function normalizeCharityKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function sanitizeCell(value: string): string {
  const trimmed = value.trim();
  if (/^[=+\-@\t\r]/.test(trimmed)) {
    return `'${trimmed}`;
  }
  return trimmed;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function ensureAppTabs(): void {
  const existing = new Set(listSheets().map((s) => s.title));
  const headerOps: BatchOp[] = [];

  for (const [title, headers] of Object.entries(TAB_HEADERS)) {
    if (!existing.has(title)) {
      console.log(`Creating missing tab: ${title}`);
      execFileSync(
        'gsheets',
        ['mutate', 'add-sheet', PRIMARY_SPREADSHEET_ID, '--title', title],
        { stdio: 'inherit' }
      );
      headerOps.push({
        op: 'write',
        range: `'${title}'!A1`,
        data: [headers],
      });
    } else {
      const existingHeader = readSheetJson(`'${title}'!A1:A1`);
      if (existingHeader.length === 0 || !String((existingHeader[0] ?? [])[0] ?? '').trim()) {
        headerOps.push({
          op: 'write',
          range: `'${title}'!A1`,
          data: [headers],
        });
      }
    }
  }

  if (headerOps.length > 0) {
    executeBatch(headerOps);
  }
}

function ensureAdminUser(nowIso: string): string {
  const usersRows = readSheetJson("'Users'!A1:H");
  for (let i = 1; i < usersRows.length; i++) {
    const row = usersRows[i] ?? [];
    const email = String(row[1] ?? '').trim().toLowerCase();
    if (email === ADMIN_EMAIL) {
      const userId = String(row[0] ?? '').trim();
      if (userId) return userId;
    }
  }

  const userId = randomUUID();
  executeBatch([
    {
      op: 'append',
      range: "'Users'!A1",
      data: [[userId, ADMIN_EMAIL, ADMIN_DISPLAY_NAME, 'admin', 'active', 1, nowIso, nowIso]],
    },
  ]);
  console.log(`Seeded admin user ${ADMIN_EMAIL} (${userId})`);
  return userId;
}

function main(): void {
  const apply = process.argv.slice(2).includes('--apply');

  const parsedByTab = LEGACY_TABS.map((tab) => {
    const rows = readSheetJson(`'${tab}'!A1:Z`);
    const parsed = parseLegacyYearSheet(tab, rows);
    const parsedGrand = round2(parsed.parsedTotals.goods + parsed.parsedTotals.cash);
    const reportedGrand = round2(parsed.reportedTotals.goods + parsed.reportedTotals.cash);

    console.log(`\n=== Legacy Tab ${tab} ===`);
    console.log(
      `Goods : parsed $${parsed.parsedTotals.goods.toFixed(2)} vs reported $${parsed.reportedTotals.goods.toFixed(2)}`
    );
    console.log(
      `Cash  : parsed $${parsed.parsedTotals.cash.toFixed(2)} vs reported $${parsed.reportedTotals.cash.toFixed(2)}`
    );
    console.log(
      `Total : parsed $${parsedGrand.toFixed(2)} vs reported $${reportedGrand.toFixed(2)}`
    );
    console.log(
      `Counts: ${parsed.charities.length} charities, ${parsed.donations.length} donations`
    );
    if (parsed.discrepancies.length > 0) {
      console.log(`Discrepancies (${parsed.discrepancies.length}):`);
      for (const d of parsed.discrepancies) {
        console.log(`  - ${d}`);
      }
    }

    return { tab, parsed };
  });

  const force = process.argv.slice(2).includes('--force');
  if (!apply) {
    console.log('\nDry-run complete. Re-run with --apply to create tabs and seed Brian’s history.');
    return;
  }

  // Enforce 100% total reconciliation before writing unless --force
  for (const { tab, parsed } of parsedByTab) {
    const goodsDiff = Math.abs(parsed.parsedTotals.goods - parsed.reportedTotals.goods);
    const cashDiff = Math.abs(parsed.parsedTotals.cash - parsed.reportedTotals.cash);
    if (!force && (goodsDiff > 0.02 || cashDiff > 0.02)) {
      console.error(
        `ABORT: Tab ${tab} total mismatch (goods diff $${goodsDiff.toFixed(2)}, cash diff $${cashDiff.toFixed(2)}). Pass --force to override.`
      );
      process.exit(1);
    }
  }

  const nowIso = new Date().toISOString();
  ensureAppTabs();
  const adminUserId = ensureAdminUser(nowIso);

  // Load existing charities for Brian
  const charityRows = readSheetJson("'Charities'!A1:H");
  const charityIdByKey = new Map<string, string>();
  for (let i = 1; i < charityRows.length; i++) {
    const row = charityRows[i] ?? [];
    if (String(row[1] ?? '').trim() !== adminUserId) continue;
    const charityId = String(row[0] ?? '').trim();
    const name = String(row[2] ?? '').trim();
    if (charityId && name) {
      charityIdByKey.set(normalizeCharityKey(name), charityId);
    }
  }

  // Load existing source_keys for idempotent dedup
  const donationRows = readSheetJson("'Donations'!A1:R");
  const existingSourceKeys = new Set<string>();
  for (let i = 1; i < donationRows.length; i++) {
    const sourceKey = String((donationRows[i] ?? [])[15] ?? '').trim();
    if (sourceKey) existingSourceKeys.add(sourceKey);
  }

  // Track donation types seen per charity to assign default_type cleanly
  const typesByCharityKey = new Map<string, Set<'goods' | 'cash'>>();
  for (const { parsed } of parsedByTab) {
    for (const d of parsed.donations) {
      const k = normalizeCharityKey(d.charityKey);
      const set = typesByCharityKey.get(k) ?? new Set<'goods' | 'cash'>();
      set.add(d.type);
      typesByCharityKey.set(k, set);
    }
  }

  const newCharityRows: unknown[][] = [];
  const newDonationRows: unknown[][] = [];
  let skippedDuplicates = 0;

  for (const { tab, parsed } of parsedByTab) {
    const localCharityMap = new Map<string, string>();

    for (const c of parsed.charities) {
      const normKey = c.key || normalizeCharityKey(c.name);
      let charityId = charityIdByKey.get(normKey);
      if (!charityId) {
        charityId = randomUUID();
        charityIdByKey.set(normKey, charityId);

        const seenTypes = typesByCharityKey.get(normKey);
        let defaultType: CharityDefaultType = 'both';
        if (seenTypes && seenTypes.size === 1) {
          defaultType = seenTypes.has('cash') ? 'cash' : 'goods';
        }

        newCharityRows.push([
          charityId,
          adminUserId,
          sanitizeCell(c.name),
          sanitizeCell(c.address),
          sanitizeCell(c.ein),
          defaultType,
          false,
          nowIso,
        ]);
      }
      localCharityMap.set(normKey, charityId);
    }

    const resolveCharityId = (charityKey: string): string => {
      const norm = normalizeCharityKey(charityKey);
      const direct = localCharityMap.get(norm) ?? charityIdByKey.get(norm);
      if (direct) return direct;

      const fallbackId = randomUUID();
      charityIdByKey.set(norm, fallbackId);
      newCharityRows.push([
        fallbackId,
        adminUserId,
        sanitizeCell(charityKey),
        '',
        '',
        'both',
        false,
        nowIso,
      ]);
      return fallbackId;
    };

    for (const d of parsed.donations) {
      if (existingSourceKeys.has(d.sourceKey)) {
        skippedDuplicates++;
        continue;
      }
      existingSourceKeys.add(d.sourceKey);

      const charityId = resolveCharityId(d.charityKey);
      const yearMatch = /^(\d{4})-/.exec(d.donationDate);
      const taxYear = yearMatch ? Number(yearMatch[1]) : Number(tab);

      newDonationRows.push([
        randomUUID(),
        adminUserId,
        taxYear,
        charityId,
        d.donationDate,
        d.type,
        d.type === 'goods' ? sanitizeCell(d.itemName ?? '') : '',
        d.type === 'goods' ? sanitizeCell(d.category ?? '') : '',
        d.type === 'goods' ? (d.quality ?? '') : '',
        d.type === 'goods' ? (d.quantity ?? '') : '',
        d.type === 'goods' ? (d.unitFmv ?? '') : '',
        d.type === 'cash' ? (d.paymentType ?? '') : '',
        d.type === 'cash' ? sanitizeCell(d.receiptRef ?? '') : '',
        round2(d.totalValue),
        '',
        d.sourceKey,
        nowIso,
        nowIso,
      ]);
    }
  }

  const batchOps: BatchOp[] = [];
  if (newCharityRows.length > 0) {
    batchOps.push({
      op: 'append',
      range: "'Charities'!A1",
      data: newCharityRows,
    });
  }
  if (newDonationRows.length > 0) {
    batchOps.push({
      op: 'append',
      range: "'Donations'!A1",
      data: newDonationRows,
    });
  }

  executeBatch(batchOps);

  // Post-write readback verification
  const verifyRows = readSheetJson("'Donations'!A1:R");
  const totalsByYear = new Map<number, { goods: number; cash: number }>();
  for (let i = 1; i < verifyRows.length; i++) {
    const row = verifyRows[i] ?? [];
    if (String(row[1] ?? '').trim() !== adminUserId) continue;
    const yr = Number(row[2] ?? 0);
    const typ = String(row[5] ?? '');
    const val = Number(row[13] ?? 0);
    const cur = totalsByYear.get(yr) ?? { goods: 0, cash: 0 };
    if (typ === 'goods') cur.goods = round2(cur.goods + val);
    else if (typ === 'cash') cur.cash = round2(cur.cash + val);
    totalsByYear.set(yr, cur);
  }

  console.log('\n=== Legacy Seed Applied & Verified ===');
  console.log(`New charities added  : ${newCharityRows.length}`);
  console.log(`New donations added  : ${newDonationRows.length}`);
  console.log(`Duplicate skipped    : ${skippedDuplicates}`);
  for (const { tab, parsed } of parsedByTab) {
    const yr = Number(tab);
    const actual = totalsByYear.get(yr) ?? { goods: 0, cash: 0 };
    console.log(
      `Verified ${yr}: Goods $${actual.goods.toFixed(2)} (expected $${parsed.reportedTotals.goods.toFixed(2)}) | Cash $${actual.cash.toFixed(2)} (expected $${parsed.reportedTotals.cash.toFixed(2)})`
    );
  }
}

main();
