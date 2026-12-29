import type { CatalogItem, GoodsQuality } from './types';
import { formatCatalogDisplayCategory } from './catalogTree';

export interface ParsedBulkLine {
  rawLine: string;
  itemQuery: string;
  quantity: number;
  qualityOverride?: GoodsQuality;
}

export interface BulkMatchCandidate {
  item: CatalogItem;
  score: number;
}

export interface BulkMatchedRow {
  id: string;
  rawLine: string;
  itemQuery: string;
  quantity: number;
  quality: GoodsQuality;
  confidence: 'matched' | 'review' | 'custom';
  selectedItem: CatalogItem | null;
  candidates: BulkMatchCandidate[];
  itemName: string;
  category: string;
  unitFmv: number;
  included: boolean;
}

const STOP_WORDS = new Set(['a', 'an', 'the', 'of', 'and', 'for', 'with', 'in', 'to', 'pair', 'set']);

function singularize(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.endsWith('ches') || word.endsWith('shes') || word.endsWith('xes') || word.endsWith('ses')) {
    return word.slice(0, -2);
  }
  if (word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0 && !STOP_WORDS.has(w))
    .map(singularize);
}

/**
 * Parses freeform pasted lists or CSV lines such as:
 * - "3 men's dress shirts"
 * - "End Table x2"
 * - "- 4 hardcover books (medium)"
 * - "Dress Shirt, 3, High"
 */
const UNIT_WORDS = new Set(['inch', 'inches', 'in', 'ft', 'foot', 'feet', 'gb', 'mb', 'tb', 'lb', 'lbs', 'oz', 'qt', 'gal', 'mm', 'cm', 'w', 'v', 'disc', 'piece', 'pc']);

function splitCsvLine(line: string, delim: string): string[] {
  if (delim === '\t') return line.split('\t').map((p) => p.trim());
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseBulkLines(rawText: string): ParsedBulkLine[] {
  const lines = rawText.split(/\r?\n/);
  const out: ParsedBulkLine[] = [];
  let seenFirstNonEmpty = false;

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim();
    if (!line) continue;
    // Skip common CSV header on first non-empty line
    if (!seenFirstNonEmpty) {
      seenFirstNonEmpty = true;
      if (/^(item|description|donated\s*items?)\s*[,\t]/i.test(line)) continue;
    }

    // Strip leading bullets or numbering ("- ", "* ", "• ", "1. ", "1) ")
    line = line.replace(/^(?:[-*•]+|\d+[.)])\s+/, '').trim();
    if (!line) continue;

    let quantity = 1;
    let qualityOverride: GoodsQuality | undefined;
    let itemQuery = line;

    // Check CSV/TSV format: "Item, Qty[, Quality]"
    const delim = line.includes('\t') ? '\t' : line.includes(',') ? ',' : '';
    if (delim) {
      const parts = splitCsvLine(line, delim);
      if (parts.length >= 2) {
        const p1Num = Number(parts[0]);
        const p2Num = Number(parts[1]);
        const parseQual = (s?: string): GoodsQuality | undefined => {
          const q = (s || '').toLowerCase();
          if (q === 'high') return 'High';
          if (q === 'medium' || q === 'med') return 'Medium';
          if (q === 'custom') return 'Custom';
          return undefined;
        };
        if (Number.isInteger(p2Num) && p2Num >= 1 && p2Num <= 10000) {
          itemQuery = parts[0];
          quantity = p2Num;
          qualityOverride = parseQual(parts[2]);
        } else if (Number.isInteger(p1Num) && p1Num >= 1 && p1Num <= 10000 && parts[1]) {
          quantity = p1Num;
          itemQuery = parts[1];
          qualityOverride = parseQual(parts[2]);
        }
      }
    }

    // Inline quality suffix "(high)" / "(medium)"
    const qualMatch = /\((high|medium|med)\)\s*$/i.exec(itemQuery);
    if (qualMatch) {
      qualityOverride = qualMatch[1].toLowerCase().startsWith('h') ? 'High' : 'Medium';
      itemQuery = itemQuery.slice(0, qualMatch.index).trim();
    }

    // Trailing "x3" / "x 3" / "(3)"
    const trailQty = /(?:\s*[x×]\s*(\d+)|\s*\((\d+)\))\s*$/i.exec(itemQuery);
    if (trailQty) {
      const n = Number(trailQty[1] || trailQty[2]);
      if (Number.isInteger(n) && n >= 1 && n <= 10000) {
        quantity = n;
        itemQuery = itemQuery.slice(0, trailQty.index).trim();
      }
    } else {
      // Leading "3 dress shirts" or "3x dress shirts" (skip dimension prefixes like "42 inch TV")
      const leadQty = /^(\d+)\s*([x×])?\s+(.+)$/i.exec(itemQuery);
      if (leadQty) {
        const n = Number(leadQty[1]);
        const rest = leadQty[3].trim();
        const firstWord = rest.split(/\s+/)[0]?.toLowerCase().replace(/[^a-z]/g, '') || '';
        const isDimension = !leadQty[2] && UNIT_WORDS.has(firstWord);
        if (!isDimension && Number.isInteger(n) && n >= 1 && n <= 10000) {
          quantity = n;
          itemQuery = rest;
        }
      }
    }

    // Check quality suffix again in case "(medium) (2)" had qty after quality
    const qualAfter = /\((high|medium|med)\)\s*$/i.exec(itemQuery);
    if (qualAfter) {
      qualityOverride = qualAfter[1].toLowerCase().startsWith('h') ? 'High' : 'Medium';
      itemQuery = itemQuery.slice(0, qualAfter.index).trim();
    }

    if (itemQuery) {
      out.push({ rawLine: lines[i].trim(), itemQuery, quantity, qualityOverride });
    }
  }

  return out;
}

export function matchBulkListToCatalog(
  rawText: string,
  catalog: CatalogItem[],
  defaultQuality: GoodsQuality = 'High'
): BulkMatchedRow[] {
  const activeCatalog = catalog.filter((c) => c.active !== false);
  const indexed = activeCatalog.map((item) => {
    const itemNorm = item.item.toLowerCase().trim();
    const itemTokens = new Set(tokenize(item.item));
    const fullTokens = new Set(
      tokenize(`${item.displayCategory || ''} ${item.path.join(' ')} ${item.item}`)
    );
    return { item, itemNorm, itemTokens, fullTokens };
  });

  const parsed = parseBulkLines(rawText);

  return parsed.map((line, idx) => {
    const qLower = line.itemQuery.toLowerCase().trim();
    const qTokens = tokenize(line.itemQuery);
    const qSet = new Set(qTokens);

    const scored: BulkMatchCandidate[] = [];
    for (const entry of indexed) {
      let score = 0;
      if (entry.itemNorm === qLower) {
        score = 1.0;
      } else if (qTokens.length > 0) {
        let itemHits = 0;
        let fullHits = 0;
        for (const t of qSet) {
          if (entry.itemTokens.has(t)) itemHits++;
          if (entry.fullTokens.has(t)) fullHits++;
        }
        if (fullHits === 0) continue;

        const recallFull = fullHits / qSet.size;
        const precisionItem =
          entry.itemTokens.size > 0 ? itemHits / entry.itemTokens.size : 0;
        const unionSize = new Set([...qSet, ...entry.itemTokens]).size;
        const jaccardItem = unionSize > 0 ? itemHits / unionSize : 0;

        score = recallFull * 0.55 + jaccardItem * 0.3 + precisionItem * 0.15;
        if (entry.itemNorm.includes(qLower) || qLower.includes(entry.itemNorm)) {
          score = Math.min(0.95, score + 0.15);
        }
      }

      if (score >= 0.35) {
        scored.push({ item: entry.item, score });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.item.item.localeCompare(b.item.item));
    const top = scored.slice(0, 6);
    const best = top[0] ?? null;
    const quality = line.qualityOverride ?? defaultQuality;

    if (best && best.score >= 0.72) {
      const fmv = quality === 'Medium' ? best.item.effectiveMedium : best.item.effectiveHigh;
      return {
        id: `bulk-${idx}`,
        rawLine: line.rawLine,
        itemQuery: line.itemQuery,
        quantity: line.quantity,
        quality,
        confidence: 'matched',
        selectedItem: best.item,
        candidates: top,
        itemName: best.item.item,
        category: formatCatalogDisplayCategory(best.item),
        unitFmv: fmv,
        included: true,
      };
    }

    if (best && best.score >= 0.4) {
      const fmv = quality === 'Medium' ? best.item.effectiveMedium : best.item.effectiveHigh;
      return {
        id: `bulk-${idx}`,
        rawLine: line.rawLine,
        itemQuery: line.itemQuery,
        quantity: line.quantity,
        quality,
        confidence: 'review',
        selectedItem: best.item,
        candidates: top,
        itemName: best.item.item,
        category: formatCatalogDisplayCategory(best.item),
        unitFmv: fmv,
        included: true,
      };
    }

    return {
      id: `bulk-${idx}`,
      rawLine: line.rawLine,
      itemQuery: line.itemQuery,
      quantity: line.quantity,
      quality: 'Custom',
      confidence: 'custom',
      selectedItem: null,
      candidates: top,
      itemName: line.itemQuery,
      category: '',
      unitFmv: 0,
      included: true,
    };
  });
}
