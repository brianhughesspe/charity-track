import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import {
  filterApprovableComps,
  validateAiCompProposals,
  type AiCompProposal,
  type ValidatedAiComp,
} from '../src/shared/aiCompValidator';
import type { CatalogItem } from '../src/shared/types';

const PRIMARY_SPREADSHEET_ID = '16YRNob6N78Hzt0sUuDsBVlVN_DyjfDFDIlqyfupOXG0';
const GEMINI_MODEL = 'gemini-2.5-flash';
const BATCH_SIZE = 10;

interface BatchOp {
  op: 'read' | 'write' | 'append' | 'clear';
  range: string;
  data?: unknown[][];
}

interface CliArgs {
  category?: string;
  limit?: number;
  applyPath?: string;
}

function parseCliArgs(argv: string[]): CliArgs {
  const result: CliArgs = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--category' && argv[i + 1]) {
      result.category = argv[++i];
    } else if (arg === '--limit' && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isInteger(parsed) && parsed > 0) {
        result.limit = parsed;
      }
    } else if (arg === '--apply' && argv[i + 1]) {
      result.applyPath = argv[++i];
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

function executeBatch(ops: BatchOp[]): void {
  if (ops.length === 0) return;
  const tmpFile = path.join(os.tmpdir(), `charity-track-ai-${Date.now()}.json`);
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
    if (!category || !item) continue;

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

    const pathSegments = [category, sub1, sub2, sub3].filter(
      (seg, idx, arr) => seg.length > 0 && (idx === 0 || seg !== arr[idx - 1])
    );

    items.push({
      rowIndex: i + 1,
      category,
      sub1,
      sub2,
      sub3,
      path: pathSegments,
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

function extractProposalsJson(text: string): AiCompProposal[] {
  const stripped = text
    .replace(/^```(?:json)?\s*/im, '')
    .replace(/\s*```\s*$/im, '')
    .trim();
  const start = stripped.indexOf('[');
  const end = stripped.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) {
    return [];
  }
  const parsed = JSON.parse(stripped.slice(start, end + 1));
  if (!Array.isArray(parsed)) return [];
  return parsed.map((entry) => ({
    rowIndex: Number(entry.rowIndex),
    proposedHigh: Number(entry.proposedHigh),
    proposedMedium: Number(entry.proposedMedium),
    rationale: String(entry.rationale ?? ''),
    sources: Array.isArray(entry.sources) ? entry.sources.map(String) : [],
  }));
}

async function applyDiffFile(diffPath: string): Promise<void> {
  const resolved = path.resolve(process.cwd(), diffPath);
  const raw = JSON.parse(fs.readFileSync(resolved, 'utf8')) as
    | ValidatedAiComp[]
    | { entries?: ValidatedAiComp[] };
  const entries = Array.isArray(raw) ? raw : (raw.entries ?? []);

  const { toApply, blocked } = filterApprovableComps(entries);

  if (blocked.length > 0) {
    console.log(`\nBlocked ${blocked.length} unapproved/invalid entry(ies):`);
    for (const b of blocked) {
      const reason = b.flagReason
        ? `${b.flagReason} (approved=${b.approved})`
        : `approved=${b.approved}`;
      console.log(`  - Row ${b.rowIndex} (${b.item}): ${reason}`);
    }
  }

  if (toApply.length === 0) {
    console.log('\nNo approved entries to apply. Edit the diff JSON to set "approved": true on reviewed items.');
    return;
  }

  // Verify rowIndex & item name against live Valuation Guide before writing (prevents row drift)
  const liveRows = readSheetJson("'Valuation Guide'!A1:N");
  const today = new Date().toISOString().slice(0, 10);
  const tag = `ai-comp-${today}`;
  const ops: BatchOp[] = [];
  let appliedCount = 0;
  for (const entry of toApply) {
    if (!Number.isInteger(entry.rowIndex) || entry.rowIndex < 2 || entry.rowIndex > liveRows.length) {
      console.warn(`Skipping row ${entry.rowIndex} (${entry.item}): out of range.`);
      continue;
    }
    const liveItemName = String((liveRows[entry.rowIndex - 1] ?? [])[4] ?? '').trim();
    if (liveItemName.toLowerCase() !== entry.item.trim().toLowerCase()) {
      console.warn(
        `Skipping row ${entry.rowIndex}: expected "${entry.item}" but live sheet has "${liveItemName}".`
      );
      continue;
    }
    ops.push({
      op: 'write',
      range: `'Valuation Guide'!J${entry.rowIndex}:K${entry.rowIndex}`,
      data: [[entry.effectiveHigh, entry.effectiveMedium]],
    });
    ops.push({
      op: 'write',
      range: `'Valuation Guide'!M${entry.rowIndex}`,
      data: [[tag]],
    });
    appliedCount++;
  }

  executeBatch(ops);
  console.log(`\nApplied ${appliedCount} approved AI valuation update(s) (${tag}).`);
}

async function researchComps(args: CliArgs): Promise<void> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('Error: GEMINI_API_KEY environment variable is required.');
    process.exit(1);
  }

  console.log('Reading Valuation Guide...');
  const rows = readSheetJson("'Valuation Guide'!A1:N");
  let items = buildCatalogItems(rows).filter((it) => it.active);

  if (args.category) {
    const targetCat = args.category.trim().toLowerCase();
    items = items.filter((it) => it.category.toLowerCase() === targetCat);
  }

  const effectiveLimit = args.limit ?? (args.category ? items.length : 20);
  items = items.slice(0, effectiveLimit);

  if (items.length === 0) {
    console.log('No active Valuation Guide items matched the filter.');
    return;
  }

  console.log(`Researching current thrift FMVs for ${items.length} item(s) using ${GEMINI_MODEL}...`);
  const ai = new GoogleGenAI({ apiKey });
  const allProposals: AiCompProposal[] = [];

  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const batch = items.slice(i, i + BATCH_SIZE);
    const itemLines = batch.map((it) => ({
      rowIndex: it.rowIndex,
      category: it.category,
      subcategory: [it.sub1, it.sub2, it.sub3].filter(Boolean).join(' / '),
      item: it.item,
      currentHigh: it.effectiveHigh,
      currentMedium: it.effectiveMedium,
    }));

    const prompt = [
      'You are a charitable donation Fair Market Value (FMV) researcher for IRS non-cash donations.',
      'Use Google Search to check current Salvation Army Donation Value Guide, Goodwill FMV guides, and US thrift store resale comps.',
      'Do NOT use new retail prices — use realistic used/thrift values for Good/High and Fair/Medium condition.',
      'Return ONLY a JSON array (no markdown outside JSON) with one object per item:',
      '[{"rowIndex": number, "proposedHigh": number, "proposedMedium": number, "rationale": string, "sources": string[]}]',
      'Items:',
      JSON.stringify(itemLines, null, 2),
    ].join('\n\n');

    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
      },
    });

    const groundingUrls =
      response.candidates?.[0]?.groundingMetadata?.groundingChunks
        ?.map((chunk) => chunk.web?.uri)
        .filter((uri): uri is string => typeof uri === 'string' && uri.length > 0) ?? [];

    try {
      const parsed = extractProposalsJson(response.text ?? '');
      for (const p of parsed) {
        if (p.sources.length === 0 && groundingUrls.length > 0) {
          p.sources = groundingUrls.slice(0, 3);
        }
        allProposals.push(p);
      }
      console.log(`  Batch ${Math.floor(i / BATCH_SIZE) + 1}: received ${parsed.length} proposal(s)`);
    } catch (err) {
      console.warn(
        `  Batch ${Math.floor(i / BATCH_SIZE) + 1}: skipped malformed JSON response (${err instanceof Error ? err.message : String(err)})`
      );
    }
  }

  const validated = validateAiCompProposals(items, allProposals);
  const flaggedCount = validated.filter((v) => v.flagged).length;

  const today = new Date().toISOString().slice(0, 10);
  const diffsDir = path.resolve(process.cwd(), 'diffs');
  fs.mkdirSync(diffsDir, { recursive: true });
  const outPath = path.join(diffsDir, `ai-refresh-${today}.json`);

  const output = {
    generatedAt: new Date().toISOString(),
    model: GEMINI_MODEL,
    categoryFilter: args.category ?? null,
    totalResearched: items.length,
    totalValidated: validated.length,
    flaggedCount,
    entries: validated,
  };
  fs.writeFileSync(outPath, JSON.stringify(output, null, 2), 'utf8');

  console.log('\n=== AI Comp Refresh Summary ===');
  console.log(`Validated entries : ${validated.length}`);
  console.log(`Flagged (>50%)    : ${flaggedCount}`);
  console.log(`Diff file         : ${outPath}`);
  console.log('Review the diff JSON, set "approved": true on entries to accept, then run:');
  console.log(`  npm run refresh:valuations -- --apply diffs/ai-refresh-${today}.json`);
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.applyPath) {
    await applyDiffFile(args.applyPath);
  } else {
    await researchComps(args);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
