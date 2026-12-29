import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import {
  computeSourceChecksum,
  LEVEL3_ALLOWED_CATEGORIES,
  renderCatalogAuditReport,
  TARGET_TOP_CATEGORIES,
  validateCatalogAuditPlan,
  type CatalogAuditAction,
  type CatalogAuditMode,
  type CatalogAuditPlan,
} from '../src/shared/catalogAudit';
import { normalizeCatalogPath } from '../src/shared/catalogTree';
import type { CatalogItem } from '../src/shared/types';

const PRIMARY_SPREADSHEET_ID = '16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0';
const GEMINI_MODEL = 'gemini-2.5-flash';
const MAX_ATTEMPTS = 2;

interface CliArgs {
  mode: CatalogAuditMode;
  category?: string;
  validatePath?: string;
  outPath?: string;
}

function parseCliArgs(argv: string[]): CliArgs {
  const result: CliArgs = { mode: 'annual' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--mode' && argv[i + 1]) {
      const m = argv[++i];
      if (m !== 'annual' && m !== 'restructure') {
        throw new Error(`Invalid --mode "${m}". Expected "annual" or "restructure".`);
      }
      result.mode = m;
    } else if (arg === '--category' && argv[i + 1]) {
      result.category = argv[++i];
    } else if (arg === '--validate' && argv[i + 1]) {
      result.validatePath = argv[++i];
    } else if (arg === '--out' && argv[i + 1]) {
      result.outPath = argv[++i];
    }
  }
  return result;
}

function readSheetJson(range: string): unknown[][] {
  const out = execFileSync(
    'gsheets',
    ['readonly', 'read', PRIMARY_SPREADSHEET_ID, range, '--json'],
    { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 }
  );
  return JSON.parse(out) as unknown[][];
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

function extractActionsJson(text: string): CatalogAuditAction[] {
  const stripped = text
    .replace(/^```(?:json)?\s*/im, '')
    .replace(/\s*```\s*$/im, '')
    .trim();
  const start = stripped.indexOf('[');
  const end = stripped.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Response did not contain a JSON array.');
  }
  const parsed = JSON.parse(stripped.slice(start, end + 1));
  if (!Array.isArray(parsed)) {
    throw new Error('Parsed JSON is not an array.');
  }
  return parsed as CatalogAuditAction[];
}

function printSummary(
  planPath: string,
  reportPath: string,
  liveChecksum: string,
  plan: CatalogAuditPlan,
  validation: ReturnType<typeof validateCatalogAuditPlan>
): void {
  const { stats } = validation;
  console.log('\n=== Catalog Audit Summary ===');
  console.log(`Mode             : ${plan.mode}`);
  console.log(`Source rows      : ${stats.sourceTotalCount} total (${stats.sourceActiveCount} active)`);
  console.log(`Resulting active : ${stats.resultingActiveCount}`);
  console.log(
    `Actions          : keep=${stats.keptCount} (modified=${stats.renamedOrMovedCount}), merge=${stats.mergedActionCount} (${stats.mergedSourceCount} src), retire=${stats.retiredCount}, add=${stats.addedCount}`
  );
  console.log(`Flagged          : ${stats.flaggedCount} (${stats.unapprovedFlaggedCount} unapproved)`);
  console.log(`Errors / Warns   : ${validation.errors.length} / ${validation.warnings.length}`);
  if (liveChecksum !== plan.sourceChecksum) {
    console.warn(
      `WARNING: Plan checksum (${plan.sourceChecksum}) differs from live sheet (${liveChecksum}).`
    );
  }
  console.log(`Plan JSON        : ${planPath}`);
  console.log(`Report Markdown  : ${reportPath}`);
}

function runValidateMode(validatePath: string): void {
  const resolved = path.resolve(process.cwd(), validatePath);
  if (!fs.existsSync(resolved)) {
    console.error(`Error: Plan file not found: ${resolved}`);
    process.exit(1);
  }
  console.log('Reading live Valuation Guide...');
  const liveRows = readSheetJson("'Valuation Guide'!A1:N");
  const liveItems = buildCatalogItems(liveRows);
  const liveChecksum = computeSourceChecksum(liveItems);

  const plan = JSON.parse(fs.readFileSync(resolved, 'utf8')) as CatalogAuditPlan;
  const validation = validateCatalogAuditPlan(liveItems, plan);
  const reportMd = renderCatalogAuditReport(liveItems, plan, validation);

  const reportPath = resolved.replace(/\.json$/i, '.md');
  fs.writeFileSync(reportPath, reportMd, 'utf8');
  printSummary(resolved, reportPath, liveChecksum, plan, validation);

  if (validation.errors.length > 0) {
    console.error('\nValidation FAILED with hard error(s):');
    for (const err of validation.errors.slice(0, 25)) {
      console.error(`  - [${err.code}] ${err.message}`);
    }
    if (validation.errors.length > 25) {
      console.error(`  ... and ${validation.errors.length - 25} more (see Markdown report).`);
    }
    process.exit(1);
  }

  console.log('\nValidation PASSED. Dry-run apply command:');
  console.log(`  npm run apply:catalog -- --plan ${path.relative(process.cwd(), resolved)}`);
}

async function runGeminiAudit(args: CliArgs): Promise<void> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('Error: GEMINI_API_KEY is required (or pass --validate <plan.json>).');
    process.exit(1);
  }

  console.log('Reading live Valuation Guide...');
  const liveRows = readSheetJson("'Valuation Guide'!A1:N");
  const liveItems = buildCatalogItems(liveRows);
  const liveChecksum = computeSourceChecksum(liveItems);

  let activeItems = liveItems.filter((it) => it.active);
  if (args.category) {
    const target = args.category.trim().toLowerCase();
    activeItems = activeItems.filter((it) => it.category.toLowerCase() === target);
  }
  if (activeItems.length === 0) {
    console.log('No active Valuation Guide items matched the filter.');
    return;
  }

  const byCategory = new Map<string, CatalogItem[]>();
  for (const it of activeItems) {
    const list = byCategory.get(it.category) ?? [];
    list.push(it);
    byCategory.set(it.category, list);
  }

  const ai = new GoogleGenAI({ apiKey });
  const allActions: CatalogAuditAction[] = [];

  for (const [catName, catItems] of byCategory.entries()) {
    console.log(`Auditing "${catName}" (${catItems.length} active rows) via ${GEMINI_MODEL}...`);
    const payloadItems = catItems.map((it) => ({
      rowIndex: it.rowIndex,
      category: it.category,
      sub1: it.sub1,
      sub2: it.sub2,
      sub3: it.sub3,
      displayCategory: it.displayCategory,
      item: it.item,
      effectiveHigh: it.effectiveHigh,
      effectiveMedium: it.effectiveMedium,
    }));

    const modeInstructions =
      args.mode === 'restructure'
        ? [
            'MODE: restructure — EVERY rowIndex listed below MUST appear in EXACTLY ONE keep, merge, or retire action.',
            `Map every kept/merged/added item into one of the 18 target top-level categories: ${TARGET_TOP_CATEGORIES.join(', ')}.`,
            `sub2 is ONLY allowed under: ${LEVEL3_ALLOWED_CATEGORIES.join(', ')}; leave sub2="" everywhere else.`,
            'Consolidate duplicates/bloated matrices, retire obsolete 1990s/2000s relics, rewrite fragment names into self-contained item names, and suggest modern everyday additions.',
          ].join('\n')
        : [
            'MODE: annual — Return ONLY proposed changes (keep with updates, retire newly obsolete items, or add missing modern items). Leave unchanged rows out of the array.',
            'Use current Salvation Army / Goodwill / US thrift store used FMV (NEVER new retail).',
          ].join('\n');

    const prompt = [
      'You are auditing a charitable donation IRS Fair Market Value (FMV) Valuation Guide.',
      modeInstructions,
      'Rules:',
      '- Every active (displayCategory, item) pair must be unique.',
      '- No unqualified fragment item names (no bare "Queen", "Flannel", "Small", "Bra", "Tank", "Two-Piece").',
      '- High >= Medium >= 0.50 and High <= 5000 (used thrift FMV, not retail).',
      '- sub1 must not equal category; sub2 must not equal sub1.',
      '- Return ONLY a raw JSON array of CatalogAuditAction objects:',
      '  keep: {"action":"keep","sourceRowIndex":number,"category":string,"sub1":string,"sub2":string,"displayCategory":string,"item":string,"highValue":number,"mediumValue":number,"rationale":string}',
      '  merge: {"action":"merge","sourceRowIndices":number[],"category":string,"sub1":string,"sub2":string,"displayCategory":string,"item":string,"highValue":number,"mediumValue":number,"rationale":string}',
      '  retire: {"action":"retire","sourceRowIndex":number,"reason":string}',
      '  add: {"action":"add","category":string,"sub1":string,"sub2":string,"displayCategory":string,"item":string,"highValue":number,"mediumValue":number,"rationale":string}',
      'Items:',
      JSON.stringify(payloadItems, null, 2),
    ].join('\n\n');

    let parsedActions: CatalogAuditAction[] | null = null;
    let lastError = '';
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: prompt,
          config: { tools: [{ googleSearch: {} }] },
        });
        parsedActions = extractActionsJson(response.text ?? '');
        break;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        console.warn(`  Attempt ${attempt}/${MAX_ATTEMPTS} failed for "${catName}": ${lastError}`);
      }
    }

    if (!parsedActions) {
      console.error(`  Skipping "${catName}" after ${MAX_ATTEMPTS} failed attempts (${lastError}).`);
      continue;
    }

    console.log(`  Received ${parsedActions.length} action(s) for "${catName}".`);
    allActions.push(...parsedActions);
  }

  const plan: CatalogAuditPlan = {
    version: 1,
    mode: args.mode,
    generatedAt: new Date().toISOString(),
    sourceRowCount: liveItems.length,
    sourceChecksum: liveChecksum,
    actions: allActions,
  };

  const validation = validateCatalogAuditPlan(liveItems, plan);
  const reportMd = renderCatalogAuditReport(liveItems, plan, validation);

  const today = new Date().toISOString().slice(0, 10);
  const diffsDir = path.resolve(process.cwd(), 'diffs');
  fs.mkdirSync(diffsDir, { recursive: true });
  const planPath = args.outPath
    ? path.resolve(process.cwd(), args.outPath)
    : path.join(diffsDir, `catalog-audit-${today}.json`);
  const reportPath = planPath.replace(/\.json$/i, '.md');

  fs.writeFileSync(planPath, JSON.stringify(plan, null, 2), 'utf8');
  fs.writeFileSync(reportPath, reportMd, 'utf8');

  printSummary(planPath, reportPath, liveChecksum, plan, validation);
  if (validation.errors.length > 0) {
    process.exitCode = 1;
  } else {
    console.log('\nReview the Markdown report, approve any flagged entries in JSON, then run:');
    console.log(`  npm run apply:catalog -- --plan ${path.relative(process.cwd(), planPath)}`);
  }
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.validatePath) {
    runValidateMode(args.validatePath);
  } else {
    await runGeminiAudit(args);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
