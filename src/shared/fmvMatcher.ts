export interface FmvMatchEntry {
  rowIndex: number;
  high2025: number;
  medium2025: number;
  confidence: 'exact' | 'token';
  sourceLabel: string;
}

export interface NetNewFmvItem {
  category: string;
  sub1: string;
  sub2: string;
  sub3: string;
  item: string;
  high2025: number;
  medium2025: number;
}

export interface FmvMatchResult {
  matched: FmvMatchEntry[];
  unmatchedValuation: number[];
  netNew2025: NetNewFmvItem[];
}

interface ParsedValuationRow {
  rowIndex: number;
  category: string;
  normCategory: string;
  sub1: string;
  sub2: string;
  sub3: string;
  item: string;
  normItem: string;
  fullTokens: Set<string>;
  tailTokens: Set<string>;
}

interface ParsedGuideRow {
  guideIndex: number;
  category: string;
  normCategory: string;
  descParts: string[];
  nonRootParts: string[];
  leafItem: string;
  normLeaf: string;
  normDesc: string;
  fullTokens: Set<string>;
  tailTokens: Set<string>;
  sourceLabel: string;
  high2025: number;
  medium2025: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseCurrency(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? round2(raw) : null;
  }
  const str = String(raw ?? '')
    .replace(/[$,\s]/g, '')
    .trim();
  if (!str) return null;
  const num = Number(str);
  return Number.isFinite(num) && num >= 0 ? round2(num) : null;
}

function singularizeToken(token: string): string {
  if (token.length > 4 && token.endsWith('ies')) {
    return token.slice(0, -3) + 'y';
  }
  if (token.length > 4 && /(ches|shes|xes|zes|sses)$/.test(token)) {
    return token.slice(0, -2);
  }
  if (
    token.length > 3 &&
    token.endsWith('s') &&
    !token.endsWith('ss') &&
    !token.endsWith('us') &&
    !token.endsWith('is')
  ) {
    return token.slice(0, -1);
  }
  return token;
}

function tokenizeNormalized(raw: unknown): string[] {
  const cleaned = String(raw ?? '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!cleaned) return [];
  return cleaned
    .split(/\s+/)
    .filter(Boolean)
    .map(singularizeToken);
}

function normalizePhrase(raw: unknown): string {
  return tokenizeNormalized(raw).join(' ');
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const tok of a) {
    if (b.has(tok)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function cellString(row: unknown[], index: number): string {
  return String(row[index] ?? '').trim();
}

export function matchFmvGuides(
  valuationRows: unknown[][],
  guide2025Rows: unknown[][]
): FmvMatchResult {
  const parsedValuations: ParsedValuationRow[] = [];
  for (let i = 1; i < valuationRows.length; i++) {
    const row = valuationRows[i] ?? [];
    const category = cellString(row, 0);
    const sub1 = cellString(row, 1);
    const sub2 = cellString(row, 2);
    const sub3 = cellString(row, 3);
    const item = cellString(row, 4);
    if (!category && !item) continue;

    const catTokens = new Set(tokenizeNormalized(category));
    const fullTokens = new Set(tokenizeNormalized([sub1, sub2, sub3, item].filter(Boolean).join(' ')));
    const lastSub = sub3 || sub2 || sub1;
    const tailTokens = new Set(
      tokenizeNormalized([lastSub, item].filter(Boolean).join(' ')).filter(
        (t) => !catTokens.has(t) || tokenizeNormalized(item).includes(t)
      )
    );

    parsedValuations.push({
      rowIndex: i + 1, // 1-based sheet row
      category,
      normCategory: normalizePhrase(category),
      sub1,
      sub2,
      sub3,
      item,
      normItem: normalizePhrase(item),
      fullTokens,
      tailTokens: tailTokens.size > 0 ? tailTokens : fullTokens,
    });
  }

  const parsedGuide: ParsedGuideRow[] = [];
  for (let i = 1; i < guide2025Rows.length; i++) {
    const row = guide2025Rows[i] ?? [];
    const category = cellString(row, 0);
    const descParts = [1, 2, 3, 4].map((idx) => cellString(row, idx)).filter(Boolean);
    const high2025 = parseCurrency(row[5]);
    const medium2025 = parseCurrency(row[6]);

    if (!category || descParts.length === 0) continue;
    if (high2025 === null && medium2025 === null) continue;

    const resolvedHigh = high2025 ?? medium2025 ?? 0;
    const resolvedMedium = medium2025 ?? round2(resolvedHigh * 0.7);
    const leafItem = descParts[descParts.length - 1];
    const catTokens = new Set(tokenizeNormalized(category));
    const firstPartTokens = tokenizeNormalized(descParts[0]);
    const hasRedundantRoot =
      descParts.length > 1 &&
      firstPartTokens.length > 0 &&
      firstPartTokens.every((t) => catTokens.has(t));
    const nonRootParts = hasRedundantRoot ? descParts.slice(1) : descParts;
    const fullTokens = new Set(tokenizeNormalized(descParts.join(' ')));
    const tailList = descParts
      .flatMap((part) => tokenizeNormalized(part))
      .filter((tok, idx, arr) => {
        // Strip leading generic root segment tokens redundant with category (e.g. "Automotive" in "Automotive Supplies")
        if (idx === 0 && catTokens.has(tok) && arr.length > 1) return false;
        return !catTokens.has(tok) || tokenizeNormalized(leafItem).includes(tok);
      });
    const tailTokens = new Set(tailList.length > 0 ? tailList : fullTokens);

    parsedGuide.push({
      guideIndex: i,
      category,
      normCategory: normalizePhrase(category),
      descParts,
      nonRootParts,
      leafItem,
      normLeaf: normalizePhrase(leafItem),
      normDesc: normalizePhrase(descParts.join(' ')),
      fullTokens,
      tailTokens,
      sourceLabel: `${category} / ${descParts.join(' / ')}`,
      high2025: resolvedHigh,
      medium2025: resolvedMedium,
    });
  }

  // Group counts within category for safe Pass 1 exact matching
  const valItemCountByCat = new Map<string, number>();
  for (const v of parsedValuations) {
    const key = `${v.normCategory}\0${v.normItem}`;
    valItemCountByCat.set(key, (valItemCountByCat.get(key) ?? 0) + 1);
  }
  const guideLeafCountByCat = new Map<string, number>();
  const guideDescCountByCat = new Map<string, number>();
  const guideByCat = new Map<string, ParsedGuideRow[]>();
  for (const g of parsedGuide) {
    const leafKey = `${g.normCategory}\0${g.normLeaf}`;
    guideLeafCountByCat.set(leafKey, (guideLeafCountByCat.get(leafKey) ?? 0) + 1);
    const descKey = `${g.normCategory}\0${g.normDesc}`;
    guideDescCountByCat.set(descKey, (guideDescCountByCat.get(descKey) ?? 0) + 1);
    const list = guideByCat.get(g.normCategory) ?? [];
    list.push(g);
    guideByCat.set(g.normCategory, list);
  }

  const matchedByRowIndex = new Map<number, FmvMatchEntry>();
  const usedGuideIndices = new Set<number>();

  // Pass 1: Exact normalized category + normalized item name (with uniqueness guard)
  for (const v of parsedValuations) {
    const candidates = guideByCat.get(v.normCategory);
    if (!candidates) continue;

    const isUniqueValItem = (valItemCountByCat.get(`${v.normCategory}\0${v.normItem}`) ?? 0) === 1;
    let exactHit: ParsedGuideRow | null = null;

    if (isUniqueValItem) {
      const descMatches = candidates.filter(
        (g) =>
          !usedGuideIndices.has(g.guideIndex) &&
          g.normDesc === v.normItem &&
          (guideDescCountByCat.get(`${g.normCategory}\0${g.normDesc}`) ?? 0) === 1
      );
      if (descMatches.length === 1) {
        exactHit = descMatches[0];
      } else {
        const leafMatches = candidates.filter(
          (g) =>
            !usedGuideIndices.has(g.guideIndex) &&
            g.nonRootParts.length === 1 &&
            g.normLeaf === v.normItem &&
            (guideLeafCountByCat.get(`${g.normCategory}\0${g.normLeaf}`) ?? 0) === 1
        );
        if (leafMatches.length === 1) {
          exactHit = leafMatches[0];
        }
      }
    }

    if (exactHit) {
      usedGuideIndices.add(exactHit.guideIndex);
      matchedByRowIndex.set(v.rowIndex, {
        rowIndex: v.rowIndex,
        high2025: exactHit.high2025,
        medium2025: exactHit.medium2025,
        confidence: 'exact',
        sourceLabel: exactHit.sourceLabel,
      });
    }
  }

  // Pass 2: Token-set match within same category (Jaccard >= 0.65, unique best match)
  const TOKEN_THRESHOLD = 0.65;
  const remainingValuations = parsedValuations.filter((v) => !matchedByRowIndex.has(v.rowIndex));

  interface TokenCandidate {
    v: ParsedValuationRow;
    g: ParsedGuideRow;
    score: number;
  }

  const proposalsByGuide = new Map<number, TokenCandidate[]>();
  for (const v of remainingValuations) {
    const candidates = guideByCat.get(v.normCategory);
    if (!candidates) continue;

    let bestScore = 0;
    let bestMatches: ParsedGuideRow[] = [];

    for (const g of candidates) {
      if (usedGuideIndices.has(g.guideIndex)) continue;
      const scoreFull = jaccardSimilarity(v.fullTokens, g.fullTokens);
      const scoreTail = jaccardSimilarity(v.tailTokens, g.tailTokens);
      const score = Math.max(scoreFull, scoreTail);

      if (score >= TOKEN_THRESHOLD) {
        if (score > bestScore + 1e-9) {
          bestScore = score;
          bestMatches = [g];
        } else if (Math.abs(score - bestScore) <= 1e-9) {
          bestMatches.push(g);
        }
      }
    }

    // Require unique best guide candidate for this valuation row
    if (bestMatches.length === 1) {
      const g = bestMatches[0];
      const list = proposalsByGuide.get(g.guideIndex) ?? [];
      list.push({ v, g, score: bestScore });
      proposalsByGuide.set(g.guideIndex, list);
    }
  }

  // Resolve 1-to-1 on the guide side (unique highest score)
  for (const [guideIndex, contenders] of proposalsByGuide.entries()) {
    contenders.sort((a, b) => b.score - a.score);
    if (
      contenders.length > 1 &&
      Math.abs(contenders[0].score - contenders[1].score) <= 1e-9
    ) {
      continue;
    }
    const winner = contenders[0];
    usedGuideIndices.add(guideIndex);
    matchedByRowIndex.set(winner.v.rowIndex, {
      rowIndex: winner.v.rowIndex,
      high2025: winner.g.high2025,
      medium2025: winner.g.medium2025,
      confidence: 'token',
      sourceLabel: winner.g.sourceLabel,
    });
  }

  const matched: FmvMatchEntry[] = [];
  const unmatchedValuation: number[] = [];
  for (const v of parsedValuations) {
    const match = matchedByRowIndex.get(v.rowIndex);
    if (match) {
      matched.push(match);
    } else {
      unmatchedValuation.push(v.rowIndex);
    }
  }

  const netNew2025: NetNewFmvItem[] = parsedGuide
    .filter((g) => !usedGuideIndices.has(g.guideIndex))
    .map((g) => {
      const parents = g.descParts.slice(0, -1);
      return {
        category: g.category,
        sub1: parents[0] ?? '',
        sub2: parents[1] ?? '',
        sub3: parents[2] ?? '',
        item: g.leafItem,
        high2025: g.high2025,
        medium2025: g.medium2025,
      };
    });

  return { matched, unmatchedValuation, netNew2025 };
}
