import type { CatalogItem, CatalogTreeNode } from './types';
import { round2 } from './validation';

function collapseSegments(segments: string[]): string[] {
  const result: string[] = [];
  for (const raw of segments) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) {
      continue;
    }
    const prev = result[result.length - 1];
    if (prev && prev.toLowerCase() === trimmed.toLowerCase()) {
      continue;
    }
    result.push(trimmed);
  }
  return result;
}

/**
 * Trims non-empty category/subcategory segments and collapses consecutive
 * identical segments (case-insensitive), preserving the first occurrence's casing.
 */
export function normalizeCatalogPath(
  category: string,
  sub1: string,
  sub2: string,
  sub3: string
): string[] {
  return collapseSegments([category, sub1, sub2, sub3]);
}

/**
 * Formats a CatalogItem's normalized category/subcategory hierarchy as "Category › Sub1 › Sub2".
 */
export function formatCatalogPath(
  item: Pick<CatalogItem, 'category' | 'sub1' | 'sub2' | 'sub3' | 'path'>
): string {
  const fromPath = Array.isArray(item.path) ? collapseSegments(item.path) : [];
  const segments =
    fromPath.length > 0
      ? fromPath
      : normalizeCatalogPath(item.category, item.sub1, item.sub2, item.sub3);
  return segments.join(' › ');
}

/**
 * Returns the concise display category (Col N) when populated, falling back to
 * the normalized browse path so legacy/untagged rows never render blank.
 */
export function formatCatalogDisplayCategory(
  item: Pick<CatalogItem, 'category' | 'sub1' | 'sub2' | 'sub3' | 'path'> & {
    displayCategory?: string;
  }
): string {
  const explicit = typeof item.displayCategory === 'string' ? item.displayCategory.trim() : '';
  if (explicit) return explicit;
  return formatCatalogPath(item);
}

/**
 * Suggests a concise Display Category from browse levels (Category, Sub1, Sub2).
 */
export function suggestDisplayCategory(category: string, sub1 = '', _sub2 = ''): string {
  const cat = (category || '').trim();
  const s1 = (sub1 || '').trim();
  const catLower = cat.toLowerCase();
  const s1Lower = s1.toLowerCase();

  if (
    catLower === 'clothing & accessories' ||
    catLower === 'clothing, footwear & accessories' ||
    catLower === 'clothing'
  ) {
    if (s1Lower === "men's" || s1Lower === "men's clothing") return "Men's Clothing";
    if (s1Lower === "women's" || s1Lower === "women's clothing") return "Women's Clothing";
    if (s1Lower === "boys'" || s1Lower === "boy's" || s1Lower === "boy's clothing" || s1Lower === "boys' clothing") {
      return "Boys' Clothing";
    }
    if (s1Lower === "girls'" || s1Lower === "girl's" || s1Lower === "girl's clothing" || s1Lower === "girls' clothing") {
      return "Girls' Clothing";
    }
    if (
      s1Lower === 'baby & toddler' ||
      s1Lower === 'baby & toddler clothing' ||
      s1Lower === "toddler's clothing" ||
      s1Lower === "infant's clothing"
    ) {
      return 'Baby & Toddler Clothing';
    }
    if (s1Lower === 'maternity' || s1Lower === 'maternity clothing') return 'Maternity Clothing';
    if (s1Lower === 'footwear') return 'Footwear';
    if (s1Lower === 'accessories' || s1Lower === 'accessories & bags') return 'Clothing Accessories';
    if (s1) return s1;
    return 'Clothing';
  }

  if (catLower === 'toys, hobbies & gaming') {
    if (s1Lower === 'video gaming') return 'Video Gaming';
    return 'Toys & Hobbies';
  }
  if (catLower === 'furniture & home decor' || catLower === 'furniture, lighting & home decor') {
    return 'Furniture & Decor';
  }
  if (catLower === 'baby & kids gear') return 'Baby Gear';
  if (catLower === 'lawn, garden & patio') return 'Lawn & Patio';
  return cat;
}

export function stripFormulaEscape(value: string): string {
  return String(value ?? '').trim().replace(/^'(?=[=+\-@\t\r])/, '').trim();
}

interface CatalogLookupLayer {
  byDisplayCatAndName: Map<string, CatalogItem[]>;
  byPathAndName: Map<string, CatalogItem[]>;
  byCatAndName: Map<string, CatalogItem[]>;
  byName: Map<string, CatalogItem[]>;
}

export interface CatalogMatchIndex {
  active: CatalogLookupLayer;
  inactive: CatalogLookupLayer;
}

function makeEmptyLayer(): CatalogLookupLayer {
  return {
    byDisplayCatAndName: new Map(),
    byPathAndName: new Map(),
    byCatAndName: new Map(),
    byName: new Map(),
  };
}

function pushToLayer(layer: CatalogLookupLayer, item: CatalogItem): void {
  const nameKey = item.item.trim().toLowerCase();
  if (!nameKey) return;
  const displayCat = formatCatalogDisplayCategory(item).toLowerCase();
  const fullPath = formatCatalogPath(item).toLowerCase();
  const topCat = item.category.trim().toLowerCase();

  const add = (map: Map<string, CatalogItem[]>, key: string) => {
    const arr = map.get(key);
    if (arr) arr.push(item);
    else map.set(key, [item]);
  };

  if (displayCat) add(layer.byDisplayCatAndName, `${displayCat}|${nameKey}`);
  if (fullPath) add(layer.byPathAndName, `${fullPath}|${nameKey}`);
  if (topCat) add(layer.byCatAndName, `${topCat}|${nameKey}`);
  add(layer.byName, nameKey);
}

/**
 * Builds an active-first lookup index over catalog items for ambiguity-safe donation matching.
 */
export function buildCatalogMatchIndex(catalog: CatalogItem[]): CatalogMatchIndex {
  const active = makeEmptyLayer();
  const inactive = makeEmptyLayer();
  for (const item of catalog) {
    pushToLayer(item.active === false ? inactive : active, item);
  }
  return { active, inactive };
}

function pickUnambiguousCandidate(
  candidates: CatalogItem[] | undefined,
  unitFmv?: number | null
): CatalogItem | null {
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  if (unitFmv !== null && unitFmv !== undefined && Number.isFinite(unitFmv)) {
    const target = round2(unitFmv);
    const fmvMatches = candidates.filter(
      (c) => round2(c.effectiveHigh) === target || round2(c.effectiveMedium) === target
    );
    if (fmvMatches.length === 1) return fmvMatches[0];
  }
  return null;
}

/**
 * Matches a donation row back to its CatalogItem without overwriting removed qualified paths,
 * hijacking custom items, letting inactive rows override active ones, or guessing on ambiguity.
 */
export function findCatalogMatchForDonation(
  index: CatalogMatchIndex,
  query: {
    itemName: string;
    category?: string;
    unitFmv?: number | null;
    isCustom?: boolean;
  }
): CatalogItem | null {
  const nameKey = stripFormulaEscape(query.itemName || '').toLowerCase();
  if (!nameKey) return null;
  const rawCat = stripFormulaEscape(query.category || '');
  const rawCatLower = rawCat.toLowerCase();

  const lookup = (selector: (layer: CatalogLookupLayer) => CatalogItem[] | undefined) => {
    const activeCandidates = selector(index.active);
    if (activeCandidates && activeCandidates.length > 0) {
      return pickUnambiguousCandidate(activeCandidates, query.unitFmv);
    }
    return pickUnambiguousCandidate(selector(index.inactive), query.unitFmv);
  };

  if (rawCat.includes('›')) {
    // Qualified path: match exact full path only; never fall back to a different subcategory.
    return lookup((l) => l.byPathAndName.get(`${rawCatLower}|${nameKey}`));
  }

  if (rawCatLower) {
    // Concise displayCategory or legacy top-level category: prefer active exact displayCategory
    // or active exact path match before active top-level category or inactive fallbacks.
    const activeDisplay = index.active.byDisplayCatAndName.get(`${rawCatLower}|${nameKey}`);
    if (activeDisplay && activeDisplay.length > 0) {
      return pickUnambiguousCandidate(activeDisplay, query.unitFmv);
    }
    const activeExact = index.active.byPathAndName.get(`${rawCatLower}|${nameKey}`);
    if (activeExact && activeExact.length > 0) {
      return pickUnambiguousCandidate(activeExact, query.unitFmv);
    }
    const activeCat = index.active.byCatAndName.get(`${rawCatLower}|${nameKey}`);
    if (activeCat && activeCat.length > 0) {
      return pickUnambiguousCandidate(activeCat, query.unitFmv);
    }
    const inactiveDisplay = index.inactive.byDisplayCatAndName.get(`${rawCatLower}|${nameKey}`);
    if (inactiveDisplay && inactiveDisplay.length > 0) {
      return pickUnambiguousCandidate(inactiveDisplay, query.unitFmv);
    }
    const inactiveExact = index.inactive.byPathAndName.get(`${rawCatLower}|${nameKey}`);
    if (inactiveExact && inactiveExact.length > 0) {
      return pickUnambiguousCandidate(inactiveExact, query.unitFmv);
    }
    return pickUnambiguousCandidate(
      index.inactive.byCatAndName.get(`${rawCatLower}|${nameKey}`),
      query.unitFmv
    );
  }

  if (query.isCustom) return null;
  return lookup((l) => l.byName.get(nameKey));
}

function finalizeNode(node: CatalogTreeNode): number {
  node.children.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  );
  node.items.sort((a, b) =>
    a.item.localeCompare(b.item, undefined, { sensitivity: 'base' })
  );
  let count = node.items.length;
  for (const child of node.children) {
    count += finalizeNode(child);
  }
  node.totalItemCount = count;
  return count;
}

/**
 * Builds an alphabetically sorted hierarchical Category Explorer tree from active catalog items.
 */
export function buildCatalogTree(items: CatalogItem[]): CatalogTreeNode {
  const root: CatalogTreeNode = {
    name: 'All Categories',
    path: [],
    children: [],
    items: [],
    totalItemCount: 0,
  };

  for (const item of items) {
    if (item.active === false) {
      continue;
    }
    const itemPath =
      Array.isArray(item.path) && item.path.length > 0
        ? collapseSegments(item.path)
        : normalizeCatalogPath(item.category, item.sub1, item.sub2, item.sub3);

    let current = root;
    for (const seg of itemPath) {
      const segLower = seg.toLowerCase();
      let child = current.children.find((c) => c.name.toLowerCase() === segLower);
      if (!child) {
        child = {
          name: seg,
          path: [...current.path, seg],
          children: [],
          items: [],
          totalItemCount: 0,
        };
        current.children.push(child);
      }
      current = child;
    }
    current.items.push(item);
  }

  finalizeNode(root);
  return root;
}

function scoreCatalogMatch(item: CatalogItem, queryLower: string, tokens: string[]): number {
  const itemLower = item.item.toLowerCase();
  if (itemLower === queryLower) {
    return 5;
  }
  if (itemLower.startsWith(queryLower)) {
    return 4;
  }
  if (itemLower.includes(queryLower)) {
    return 3;
  }
  if (tokens.every((t) => itemLower.includes(t))) {
    return 2;
  }
  const displayLower = (item.displayCategory || '').trim().toLowerCase();
  if (displayLower) {
    const combined = `${displayLower} ${itemLower}`;
    if (tokens.every((t) => combined.includes(t))) {
      return 1;
    }
  }
  return 0;
}

/**
 * Performs case-insensitive multi-token search across active catalog items,
 * ranking exact and startsWith item matches above substring and path matches.
 */
export function searchCatalogItems(
  items: CatalogItem[],
  query: string,
  limit = 50
): CatalogItem[] {
  if (limit <= 0) {
    return [];
  }
  const activeItems = items.filter((item) => item.active !== false);
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return activeItems.slice(0, limit);
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: CatalogItem; score: number }> = [];

  for (const item of activeItems) {
    const pathParts =
      Array.isArray(item.path) && item.path.length > 0
        ? item.path
        : [item.sub1, item.sub2, item.sub3];
    const haystack = [item.item, item.displayCategory, item.category, ...pathParts]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    if (tokens.every((token) => haystack.includes(token))) {
      scored.push({
        item,
        score: scoreCatalogMatch(item, trimmed, tokens),
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.item.item.localeCompare(b.item.item, undefined, { sensitivity: 'base' });
  });

  return scored.slice(0, limit).map((entry) => entry.item);
}
