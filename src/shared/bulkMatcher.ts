import type { CatalogItem, GoodsQuality } from './types';
import {
  formatCatalogDisplayCategory,
  normalizeSearchQuotes,
  parseQueryTerms,
  SEARCH_SYNONYMS,
  searchCatalogItems,
  tokenizeCanonicalSearchTokens,
  tokenizeHaystackText,
  type CatalogQueryTerm,
} from './catalogTree';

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
const DEMOGRAPHIC_QUALIFIERS = new Set([
  'women',
  'woman',
  'lady',
  'female',
  'men',
  'man',
  'guy',
  'male',
  'boy',
  'girl',
  'baby',
  'toddler',
  'kid',
  'child',
  'children',
  'youth',
  'infant',
  'maternity',
  'unisex',
]);
const SYNONYM_MATCH_WEIGHT = 0.78;
const DIRECT_ITEM_BONUS = 0.06;
const CANDIDATE_MIN_SCORE = 0.18;
const MAX_CANDIDATES = 8;
const SEARCH_BACKFILL_SCORE = 0.32;

function isDemographicTerm(term: CatalogQueryTerm): boolean {
  return (
    term.alternatives.length > 0 &&
    term.alternatives.some((alt) => alt.length > 0 && alt.every((t) => DEMOGRAPHIC_QUALIFIERS.has(t)))
  );
}

/**
 * Strips leading/standalone filler words (e.g. "pairs of", "a", "the") when seeding
 * the inline Valuation Guide search box from a parsed bulk line, falling back to raw query.
 */
export function stripBulkStopWords(rawQuery: string): string {
  const trimmed = rawQuery.trim();
  if (!trimmed) return '';
  const words = trimmed.split(/\s+/);
  const kept = words.filter((w) => {
    const clean = normalizeSearchQuotes(w).replace(/[^a-z0-9]/g, '');
    if (!clean) return false;
    const stem = clean.endsWith('s') && clean.length > 3 ? clean.slice(0, -1) : clean;
    return !STOP_WORDS.has(clean) && !STOP_WORDS.has(stem);
  });
  return kept.length > 0 ? kept.join(' ') : trimmed;
}

function buildJoinedHyphenMap(raw: string): Map<string, string[]> {
  const norm = normalizeSearchQuotes(raw);
  const map = new Map<string, string[]>();
  if (!norm) return map;
  for (const part of norm.split(/[^a-z0-9'-]+/).filter(Boolean)) {
    if (!part.includes('-')) continue;
    const joinedTokens = tokenizeHaystackText(part.replace(/-/g, ''));
    const canonical = tokenizeCanonicalSearchTokens(part).filter((t) => !STOP_WORDS.has(t));
    if (joinedTokens.length === 1 && canonical.length > 0) {
      map.set(joinedTokens[0], canonical);
    }
  }
  return map;
}

function filterQueryTerms(raw: string): CatalogQueryTerm[] {
  const parsed = parseQueryTerms(raw);
  const collapsed: CatalogQueryTerm[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const cur = parsed[i];
    const next = parsed[i + 1];
    if (
      cur.alternatives.length === 1 &&
      cur.alternatives[0].length === 1 &&
      cur.alternatives[0][0] === 't' &&
      next &&
      next.alternatives.length === 1 &&
      next.alternatives[0].length === 1 &&
      next.alternatives[0][0] === 'shirt'
    ) {
      collapsed.push({ alternatives: [['tshirt'], ['t', 'shirt']] });
      i++;
      continue;
    }
    collapsed.push(cur);
  }

  const out: CatalogQueryTerm[] = [];
  const seenKeys = new Set<string>();
  for (const term of collapsed) {
    const filteredAlts = term.alternatives
      .map((alt) => alt.filter((tok) => tok.length > 0 && !STOP_WORDS.has(tok)))
      .filter((alt) => alt.length > 0);
    if (filteredAlts.length === 0) continue;
    const key = filteredAlts.map((a) => a.join('+')).join('|');
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    out.push({ alternatives: filteredAlts });
  }
  return out;
}

function matchSingleToken(
  queryTok: string,
  tokenSet: Set<string>
): { weight: number; matched: string; isDirect: boolean } | null {
  if (tokenSet.has(queryTok)) {
    return { weight: 1.0, matched: queryTok, isDirect: true };
  }
  const syns = SEARCH_SYNONYMS[queryTok];
  if (syns) {
    for (const syn of syns) {
      if (tokenSet.has(syn)) {
        return { weight: SYNONYM_MATCH_WEIGHT, matched: syn, isDirect: false };
      }
    }
  }
  return null;
}

function matchTermAgainstSet(
  term: CatalogQueryTerm,
  tokenSet: Set<string>
): { weight: number; matched: Array<{ token: string; weight: number; isDirect: boolean }> } {
  let bestWeight = 0;
  let bestMatched: Array<{ token: string; weight: number; isDirect: boolean }> = [];

  for (const alt of term.alternatives) {
    let weightSum = 0;
    const matched: Array<{ token: string; weight: number; isDirect: boolean }> = [];
    for (const tok of alt) {
      const hit = matchSingleToken(tok, tokenSet);
      if (hit) {
        weightSum += hit.weight;
        matched.push({ token: hit.matched, weight: hit.weight, isDirect: hit.isDirect });
      }
    }
    const avgWeight = alt.length > 0 ? weightSum / alt.length : 0;
    if (avgWeight > bestWeight) {
      bestWeight = avgWeight;
      bestMatched = matched;
    }
  }

  return { weight: bestWeight, matched: bestMatched };
}

/**
 * Parses freeform pasted lists or CSV lines such as:
 * - "3 men's dress shirts"
 * - "End Table x2"
 * - "- 4 hardcover books (medium)"
 * - "Dress Shirt, 3, High"
 */
const MEASUREMENT_UNIT_WORDS = new Set([
  'inch', 'inches', 'in', 'ft', 'foot', 'feet',
  'gb', 'mb', 'tb', 'lb', 'lbs', 'oz', 'qt', 'quart', 'quarts', 'gal', 'gallon', 'gallons',
  'mm', 'cm', 'w', 'watt', 'watts', 'v', 'volt', 'volts',
  'person', 'people', 'man',
]);

// Singular compound product modifiers ("4 slice toaster", "three piece suit", "five drawer dresser").
// Plurals like "three cups" or "four shelves" are NOT blocked so real item quantities still parse.
const COMPOUND_MODIFIER_WORDS = new Set([
  'piece', 'pc', 'slice', 'drawer', 'tier', 'burner', 'seat', 'seater', 'speed',
  'cup', 'pack', 'poster', 'wheel', 'wheeler', 'door', 'slot', 'port', 'channel',
  'shelf', 'story', 'way', 'step', 'ply', 'band', 'disc',
]);

function isUnitOrCompoundPrefix(rest: string): boolean {
  const words = rest.split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  const firstToken = words[0].toLowerCase();
  const firstWord = /^[a-z]+/.exec(firstToken)?.[0] || '';
  if (!firstWord) return false;
  if (MEASUREMENT_UNIT_WORDS.has(firstWord)) return true;
  if (COMPOUND_MODIFIER_WORDS.has(firstWord)) {
    const secondWord = words[1]?.toLowerCase().replace(/[^a-z]/g, '') || '';
    return words.length >= 2 && secondWord !== 'of';
  }
  return false;
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
};

const TENS_WORDS = new Set(['twenty', 'thirty', 'forty', 'fifty']);
const ONES_WORDS = new Set(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']);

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
    let hasExplicitQty = false;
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
          hasExplicitQty = true;
          qualityOverride = parseQual(parts[2]);
        } else if (Number.isInteger(p1Num) && p1Num >= 1 && p1Num <= 10000 && parts[1]) {
          quantity = p1Num;
          hasExplicitQty = true;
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
    if (!hasExplicitQty && trailQty) {
      const n = Number(trailQty[1] || trailQty[2]);
      if (Number.isInteger(n) && n >= 1 && n <= 10000) {
        quantity = n;
        hasExplicitQty = true;
        itemQuery = itemQuery.slice(0, trailQty.index).trim();
      }
    } else if (!hasExplicitQty) {
      // Leading "3 dress shirts" or "3x dress shirts" (skip dimension/compound prefixes like "42 inch TV", "4 slice toaster")
      const dozenMatch = /^(?:(a|\d+|[a-z]+)\s+)?dozen(?:\s+of)?\s+(.+)$/i.exec(itemQuery);
      let dozenMultiplier: number | null = null;
      if (dozenMatch) {
        const multRaw = (dozenMatch[1] || '').toLowerCase();
        if (!multRaw || multRaw === 'a') {
          dozenMultiplier = 1;
        } else if (/^\d+$/.test(multRaw)) {
          const parsedMult = Number(multRaw);
          if (Number.isInteger(parsedMult) && parsedMult >= 1 && parsedMult * 12 <= 10000) {
            dozenMultiplier = parsedMult;
          }
        } else if (NUMBER_WORDS[multRaw] !== undefined) {
          dozenMultiplier = NUMBER_WORDS[multRaw];
        }
      }

      if (dozenMatch && dozenMultiplier !== null) {
        const rest = dozenMatch[2].trim();
        if (rest && !isUnitOrCompoundPrefix(rest)) {
          quantity = dozenMultiplier * 12;
          hasExplicitQty = true;
          itemQuery = rest;
        }
      } else {
        const leadQty = /^(\d+)\s*([x×])?\s+(.+)$/i.exec(itemQuery);
        if (leadQty) {
          const n = Number(leadQty[1]);
          const rest = leadQty[3].trim();
          const isDimension = !leadQty[2] && isUnitOrCompoundPrefix(rest);
          if (!isDimension && Number.isInteger(n) && n >= 1 && n <= 10000) {
            quantity = n;
            hasExplicitQty = true;
            itemQuery = rest;
          }
        } else {
          const tensOnesMatch = /^([a-z]+)[\s-]+([a-z]+)\s+(.+)$/i.exec(itemQuery);
          const w1 = tensOnesMatch?.[1].toLowerCase() || '';
          const w2 = tensOnesMatch?.[2].toLowerCase() || '';
          if (tensOnesMatch && TENS_WORDS.has(w1) && ONES_WORDS.has(w2)) {
            const rest = tensOnesMatch[3].trim();
            if (rest && !isUnitOrCompoundPrefix(rest)) {
              quantity = NUMBER_WORDS[w1] + NUMBER_WORDS[w2];
              hasExplicitQty = true;
              itemQuery = rest;
            }
          } else {
            const wordQtyMatch = /^([a-z]+)\s+(.+)$/i.exec(itemQuery);
            if (wordQtyMatch) {
              const n = NUMBER_WORDS[wordQtyMatch[1].toLowerCase()];
              const rest = wordQtyMatch[2].trim();
              const nextWord = rest.split(/\s+/)[0]?.toLowerCase() || '';
              if (
                n !== undefined &&
                rest &&
                NUMBER_WORDS[nextWord] === undefined &&
                !isUnitOrCompoundPrefix(rest)
              ) {
                quantity = n;
                hasExplicitQty = true;
                itemQuery = rest;
              }
            }
          }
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

interface IndexedItemVariant {
  itemNorm: string;
  canonicalItemSet: Set<string>;
  nonQualCanonicalSet: Set<string>;
  joinedHyphenMap: Map<string, string[]>;
  itemTokenSet: Set<string>;
  isFullItem: boolean;
}

function buildIndexedVariant(rawName: string, isFullItem: boolean): IndexedItemVariant {
  const itemNorm = normalizeSearchQuotes(rawName);
  const canonicalItemSet = new Set(
    tokenizeCanonicalSearchTokens(rawName).filter((t) => !STOP_WORDS.has(t))
  );
  const nonQualCanonicalSet = new Set(
    Array.from(canonicalItemSet).filter((t) => !DEMOGRAPHIC_QUALIFIERS.has(t))
  );
  const joinedHyphenMap = buildJoinedHyphenMap(rawName);
  const itemTokenSet = new Set(
    tokenizeHaystackText(rawName).filter((t) => !STOP_WORDS.has(t))
  );
  return {
    itemNorm,
    canonicalItemSet,
    nonQualCanonicalSet,
    joinedHyphenMap,
    itemTokenSet,
    isFullItem,
  };
}

function splitSlashVariants(rawName: string): string[] {
  // Split only on top-level slashes outside parentheses, skipping numeric fractions ("1/2") and 1-char abbreviations ("A/C", "w/")
  const topParts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < rawName.length; i++) {
    const ch = rawName[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (ch === '/' && depth === 0) {
      const left = rawName.slice(start, i);
      const right = rawName.slice(i + 1);
      const hasSpaces = /\s$/.test(left) || /^\s/.test(right);
      const isFraction = /\d\s*$/.test(left) && /^\s*\d/.test(right);
      const isShortAbbrev =
        !hasSpaces && (/[a-z]$/i.test(left) && !/[a-z]{2}$/i.test(left) || /^[a-z](?:[^a-z]|$)/i.test(right));
      if (!isFraction && !isShortAbbrev) {
        topParts.push(left.trim());
        start = i + 1;
      }
    }
  }
  topParts.push(rawName.slice(start).trim());

  const out: string[] = [];
  const seen = new Set<string>();
  const addPart = (part: string) => {
    const cleaned = part.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleaned.length < 2 || /^\d+$/.test(cleaned)) return;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  };

  if (topParts.length > 1) {
    for (const p of topParts) addPart(p);
  }

  // Also expand parenthesized noun alternatives like "Doll Furniture (Bassinet / Cradle / Highchair)"
  // while skipping numeric spec lists like "(2-Slice / 4-Slice)"
  const parenRe = /\(([^()]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = parenRe.exec(rawName)) !== null) {
    const inner = m[1];
    if (!inner.includes(' / ')) continue;
    const innerParts = inner.split(/\s+\/\s+/).map((s) => s.trim()).filter(Boolean);
    if (innerParts.length < 2) continue;
    for (const ip of innerParts) {
      if (/^\d/.test(ip)) continue;
      addPart(ip);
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
    const fullVariant = buildIndexedVariant(item.item, true);
    const slashParts = splitSlashVariants(item.item);
    const variants: IndexedItemVariant[] = [fullVariant];
    for (const part of slashParts) {
      const v = buildIndexedVariant(part, false);
      if (v.canonicalItemSet.size > 0 && v.itemNorm !== fullVariant.itemNorm) {
        variants.push(v);
      }
    }
    const pathParts =
      Array.isArray(item.path) && item.path.length > 0
        ? item.path
        : [item.sub1, item.sub2, item.sub3];
    const fullTokenSet = new Set(
      tokenizeHaystackText(
        [item.displayCategory, item.category, ...pathParts, item.item]
          .filter(Boolean)
          .join(' ')
      ).filter((t) => !STOP_WORDS.has(t))
    );
    const hasSetWord = /\bsets?\b/.test(fullVariant.itemNorm);
    return {
      item,
      variants,
      fullTokenSet,
      hasSetWord,
    };
  });

  const parsed = parseBulkLines(rawText);

  return parsed.map((line, idx) => {
    const qNorm = normalizeSearchQuotes(line.itemQuery);
    const qHasSetWord = /\bsets?\b/.test(qNorm);
    const queryTerms = filterQueryTerms(line.itemQuery);
    const hasQualTerms = queryTerms.some((t) => isDemographicTerm(t));
    const hasNounTerms = queryTerms.some((t) => !isDemographicTerm(t));

    // Bare demographic headers/qualifiers with no item noun (e.g. "Women's:", "baby") stay Custom
    if (queryTerms.length > 0 && !hasNounTerms) {
      return {
        id: `bulk-${idx}`,
        rawLine: line.rawLine,
        itemQuery: line.itemQuery,
        quantity: line.quantity,
        quality: 'Custom',
        confidence: 'custom',
        selectedItem: null,
        candidates: [],
        itemName: line.itemQuery,
        category: '',
        unitFmv: 0,
        included: true,
      };
    }

    const scored: BulkMatchCandidate[] = [];
    for (const entry of indexed) {
      let bestEntryScore = 0;

      // First verify fullTokenSet recall (shared across the item and its slash-separated aliases)
      let fullWeightSum = 0;
      let nounFullWeightSum = 0;
      if (queryTerms.length > 0) {
        for (const term of queryTerms) {
          const isQual = hasNounTerms && isDemographicTerm(term);
          const fullHit = matchTermAgainstSet(term, entry.fullTokenSet);
          if (fullHit.weight <= 0) continue;
          fullWeightSum += fullHit.weight;
          if (!isQual) {
            nounFullWeightSum += fullHit.weight;
          }
        }
      }

      const exactFullMatch = entry.variants[0].itemNorm === qNorm && qNorm.length > 0;
      if (exactFullMatch) {
        bestEntryScore = 1.0;
      } else if (queryTerms.length > 0 && fullWeightSum > 0 && (!hasNounTerms || nounFullWeightSum > 0)) {
        const recallFull = fullWeightSum / queryTerms.length;

        for (const variant of entry.variants) {
          if (!variant.isFullItem && variant.itemNorm === qNorm && qNorm.length > 0) {
            if (0.98 > bestEntryScore) bestEntryScore = 0.98;
            continue;
          }

          let itemTermWeightSum = 0;
          let hasDirectItemHit = false;
          const matchedCanonicalWeights = new Map<string, number>();
          const activeCanonicalSet =
            hasQualTerms && hasNounTerms && variant.nonQualCanonicalSet.size > 0
              ? variant.nonQualCanonicalSet
              : variant.canonicalItemSet;

          for (const term of queryTerms) {
            const isQual = hasNounTerms && isDemographicTerm(term);
            if (isQual) continue;

            const itemHit = matchTermAgainstSet(term, variant.itemTokenSet);
            if (itemHit.weight > 0) {
              let hitCanonical = false;
              for (const m of itemHit.matched) {
                if (m.isDirect) hasDirectItemHit = true;
                if (activeCanonicalSet.has(m.token)) {
                  hitCanonical = true;
                  const prev = matchedCanonicalWeights.get(m.token) ?? 0;
                  if (m.weight > prev) matchedCanonicalWeights.set(m.token, m.weight);
                } else {
                  const mapped = variant.joinedHyphenMap.get(m.token);
                  if (mapped && mapped.length > 0) {
                    hitCanonical = true;
                    for (const canon of mapped) {
                      if (!activeCanonicalSet.has(canon)) continue;
                      const prev = matchedCanonicalWeights.get(canon) ?? 0;
                      if (m.weight > prev) matchedCanonicalWeights.set(canon, m.weight);
                    }
                  }
                }
              }
              itemTermWeightSum += hitCanonical ? itemHit.weight : itemHit.weight * 0.7;
            }
          }

          let canonicalWeightSum = 0;
          for (const w of matchedCanonicalWeights.values()) canonicalWeightSum += w;
          const precisionItem =
            activeCanonicalSet.size > 0
              ? Math.min(1, canonicalWeightSum / activeCanonicalSet.size)
              : 0;
          const unionSize = Math.max(
            1,
            queryTerms.length + activeCanonicalSet.size - matchedCanonicalWeights.size
          );
          const jaccardItem = Math.min(1, itemTermWeightSum / unionSize);

          let score = recallFull * 0.55 + jaccardItem * 0.3 + precisionItem * 0.15;
          if (
            recallFull >= 0.85 &&
            qNorm.length >= 3 &&
            variant.itemNorm.length >= 3 &&
            (variant.itemNorm.includes(qNorm) || qNorm.includes(variant.itemNorm))
          ) {
            score = Math.min(0.95, score + 0.15);
          }
          if (hasDirectItemHit && recallFull >= 0.85) {
            score = Math.min(0.95, score + DIRECT_ITEM_BONUS);
          }
          if (qHasSetWord && entry.hasSetWord) {
            score = Math.min(0.95, score + 0.02);
          }

          if (score > bestEntryScore) {
            bestEntryScore = score;
          }
        }
      }

      if (bestEntryScore >= CANDIDATE_MIN_SCORE) {
        scored.push({ item: entry.item, score: bestEntryScore });
      }
    }

    const compareCandidates = (a: BulkMatchCandidate, b: BulkMatchCandidate) =>
      b.score - a.score ||
      a.item.item.localeCompare(b.item.item, undefined, { sensitivity: 'base' });

    scored.sort(compareCandidates);
    const top = scored.slice(0, MAX_CANDIDATES);

    if (
      queryTerms.length > 0 &&
      (top.length === 0 || (top.length < 3 && top[0].score < 0.72))
    ) {
      const seen = new Set(top.map((c) => c.item.rowIndex));
      const fallbackHits = searchCatalogItems(activeCatalog, line.itemQuery, MAX_CANDIDATES);
      let added = false;
      for (const hit of fallbackHits) {
        if (top.length >= MAX_CANDIDATES) break;
        if (!seen.has(hit.rowIndex)) {
          seen.add(hit.rowIndex);
          top.push({ item: hit, score: SEARCH_BACKFILL_SCORE });
          added = true;
        }
      }
      if (added) {
        top.sort(compareCandidates);
      }
    }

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
