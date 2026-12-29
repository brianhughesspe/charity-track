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

const SEARCH_TOKEN_ALIASES: Record<string, string> = {
  womens: 'women',
  woman: 'women',
  womans: 'women',
  mens: 'men',
  man: 'men',
  mans: 'men',
  boys: 'boy',
  girls: 'girl',
  babies: 'baby',
  toddlers: 'toddler',
  tshirts: 'tshirt',
  tee: 'tshirt',
  tees: 'tshirt',
  ladies: 'lady',
  tvs: 'tv',
  cds: 'cd',
  pjs: 'pj',
  pajama: 'pajamas',
  sweatpant: 'sweatpants',
  cami: 'camisole',
  camis: 'camisole',
  hoodies: 'hoodie',
  hoody: 'hoodie',
  onesies: 'onesie',
  beanies: 'beanie',
  booties: 'bootie',
  neckties: 'necktie',
  movies: 'movie',
  cookies: 'cookie',
  barbies: 'barbie',
  walkies: 'walkie',
  talkies: 'talkie',
  goalies: 'goalie',
  rotisseries: 'rotisserie',
  boogies: 'boogie',
  footies: 'footie',
  nighties: 'nightie',
  brownies: 'brownie',
  selfies: 'selfie',
  smoothies: 'smoothie',
  bowties: 'bowtie',
  undies: 'undie',
};

const SEARCH_KEEP_PLURAL = new Set([
  'jeans',
  'pants',
  'shorts',
  'sweatpants',
  'headphones',
  'earbuds',
  'scissors',
  'pliers',
  'tweezers',
  'leggings',
  'pajamas',
  'tights',
  'boxers',
  'briefs',
  'suspenders',
  'clothes',
  'electronics',
]);

export const SEARCH_SYNONYMS: Record<string, readonly string[]> = {
  lady: ['women'],
  female: ['women'],
  guy: ['men'],
  male: ['men'],
  kid: ['boy', 'girl', 'baby', 'toddler', 'kid', 'child', 'children'],
  child: ['boy', 'girl', 'baby', 'toddler', 'kid', 'child', 'children'],
  children: ['boy', 'girl', 'baby', 'toddler', 'kid', 'child', 'children'],
  youth: ['boy', 'girl', 'kid', 'child', 'children'],
  infant: ['baby', 'infant', 'toddler'],
  baby: ['baby', 'infant', 'toddler'],
  boy: ['boy', 'kid', 'child'],
  girl: ['girl', 'kid', 'child'],
  couch: ['sofa', 'couch'],
  sofa: ['sofa', 'couch'],
  tv: ['tv', 'television'],
  television: ['tv', 'television'],
  bike: ['bike', 'bicycle'],
  bicycle: ['bike', 'bicycle'],
  purse: ['purse', 'handbag'],
  handbag: ['purse', 'handbag'],
  sneaker: ['sneaker', 'athletic', 'shoe'],
  shoe: ['shoe', 'sneaker'],
  sweater: ['sweater', 'cardigan', 'pullover'],
  cardigan: ['cardigan', 'sweater'],
  pullover: ['pullover', 'sweater', 'sweatshirt', 'fleece'],
  fleece: ['fleece', 'sweatshirt', 'pullover', 'jacket'],
  hoodie: ['hoodie', 'sweatshirt'],
  sweatshirt: ['sweatshirt', 'hoodie', 'pullover', 'fleece'],
  coat: ['coat', 'jacket'],
  jacket: ['jacket', 'coat'],
  pants: ['pants', 'trouser', 'slack'],
  pant: ['pants', 'trouser', 'slack'],
  slack: ['pants', 'trouser', 'slack'],
  trouser: ['pants', 'trouser', 'slack'],
  top: ['top', 'shirt', 'blouse'],
  shirt: ['shirt', 'blouse', 'tshirt', 'top', 'polo', 'henley'],
  blouse: ['blouse', 'shirt', 'top'],
  tshirt: ['tshirt', 'shirt', 'top'],
  henley: ['henley', 'polo', 'shirt'],
  polo: ['polo', 'henley', 'shirt'],
  // One-way: "camisole" matches "Tank Top" without making "tank" match fish/propane tanks
  camisole: ['camisole', 'tank'],
  robe: ['robe', 'bathrobe'],
  bathrobe: ['bathrobe', 'robe'],
  bookcase: ['bookcase', 'bookshelf'],
  bookshelf: ['bookshelf', 'bookcase'],
  luggage: ['luggage', 'suitcase'],
  suitcase: ['suitcase', 'luggage'],
  swimwear: ['swimwear', 'swimsuit'],
  swimsuit: ['swimsuit', 'swimwear'],
  pj: ['pajamas', 'nightgown', 'nightshirt'],
  pajamas: ['pajamas', 'pj', 'nightgown', 'nightshirt'],
  sleepwear: ['sleepwear', 'pajamas', 'pj', 'nightgown', 'nightshirt', 'bathrobe'],
  jogger: ['sweatpants', 'jogger'],
  sweatpants: ['sweatpants', 'jogger'],
  bedside: ['nightstand'],
  nightstand: ['nightstand', 'bedside'],
};

export function normalizeSearchQuotes(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\u2018\u2019\u201A\u201B\u2032`]/g, "'")
    .trim();
}

export function normalizeSearchToken(rawToken: string): string {
  let tok = rawToken.replace(/^'+|'+$/g, '');
  if (tok.endsWith("'s")) {
    tok = tok.slice(0, -2);
  }
  tok = tok.replace(/'/g, '');
  if (SEARCH_TOKEN_ALIASES[tok]) {
    return SEARCH_TOKEN_ALIASES[tok];
  }
  if (!SEARCH_KEEP_PLURAL.has(tok)) {
    if (tok.length > 4 && tok.endsWith('ies')) {
      tok = `${tok.slice(0, -3)}y`;
    } else if (tok.length > 4 && /(?:sh|ch|x|z|ss)es$/.test(tok)) {
      tok = tok.slice(0, -2);
    } else if (
      tok.length >= 4 &&
      tok.endsWith('s') &&
      !tok.endsWith('ss') &&
      !tok.endsWith('us') &&
      !tok.endsWith('is')
    ) {
      tok = tok.slice(0, -1);
    }
  }
  return SEARCH_TOKEN_ALIASES[tok] ?? tok;
}

export function tokenizeHaystackText(raw: string): string[] {
  const norm = normalizeSearchQuotes(raw);
  if (!norm) return [];
  const rawParts = norm.split(/[^a-z0-9'-]+/).filter(Boolean);
  const tokens: string[] = [];
  for (const part of rawParts) {
    if (part.includes('-')) {
      const joined = normalizeSearchToken(part.replace(/-/g, ''));
      if (joined) tokens.push(joined);
      for (const sub of part.split('-').filter(Boolean)) {
        const t = normalizeSearchToken(sub);
        if (t) tokens.push(t);
      }
    } else {
      const t = normalizeSearchToken(part);
      if (t) tokens.push(t);
    }
  }
  return tokens;
}

/**
 * Produces canonical normalized tokens for precision/length scoring without double-counting
 * hyphenated forms (e.g., "T-Shirt" -> ["tshirt"], "Flat-Screen TV" -> ["flat", "screen", "tv"]).
 */
export function tokenizeCanonicalSearchTokens(raw: string): string[] {
  const norm = normalizeSearchQuotes(raw);
  if (!norm) return [];
  const rawParts = norm.split(/[^a-z0-9'-]+/).filter(Boolean);
  const tokens: string[] = [];
  for (const part of rawParts) {
    if (part.includes('-')) {
      const joinedRaw = part.replace(/-/g, '').replace(/'/g, '');
      const joined = normalizeSearchToken(joinedRaw);
      if (joined && (SEARCH_TOKEN_ALIASES[joinedRaw] || joined === 'tshirt')) {
        tokens.push(joined);
      } else {
        for (const sub of part.split('-').filter(Boolean)) {
          const t = normalizeSearchToken(sub);
          if (t) tokens.push(t);
        }
      }
    } else {
      const t = normalizeSearchToken(part);
      if (t) tokens.push(t);
    }
  }
  return tokens;
}

/**
 * Parses query into AND-ed terms where each hyphenated part (e.g. "long-sleeve", "back-pack")
 * matches if EITHER its joined form (["longsleeve"]) OR all its split sub-tokens (["long", "sleeve"]) match.
 */
export interface CatalogQueryTerm {
  alternatives: string[][];
}

export function parseQueryTerms(raw: string): CatalogQueryTerm[] {
  const norm = normalizeSearchQuotes(raw);
  if (!norm) return [];
  const rawParts = norm.split(/[^a-z0-9'-]+/).filter(Boolean);
  const terms: CatalogQueryTerm[] = [];
  for (const part of rawParts) {
    if (part.includes('-')) {
      const alts: string[][] = [];
      const joined = normalizeSearchToken(part.replace(/-/g, ''));
      if (joined) alts.push([joined]);
      const subs = part
        .split('-')
        .map((s) => normalizeSearchToken(s))
        .filter(Boolean);
      if (subs.length > 0 && !(subs.length === 1 && subs[0] === joined)) {
        alts.push(subs);
      }
      if (alts.length > 0) terms.push({ alternatives: alts });
    } else {
      const t = normalizeSearchToken(part);
      if (t) terms.push({ alternatives: [[t]] });
    }
  }
  return terms;
}

function matchesSearchToken(
  queryTok: string,
  haystackTokens: string[],
  haystackSet: Set<string>
): 'direct' | 'synonym' | null {
  for (const ht of haystackTokens) {
    if (ht === queryTok || ht.startsWith(queryTok)) {
      return 'direct';
    }
    if (queryTok.length >= 5 && ht.includes(queryTok)) {
      return 'direct';
    }
  }
  const syns = SEARCH_SYNONYMS[queryTok];
  if (syns) {
    for (const syn of syns) {
      if (haystackSet.has(syn)) {
        return 'synonym';
      }
    }
  }
  return null;
}

function matchQueryTerms(
  terms: CatalogQueryTerm[],
  haystackTokens: string[],
  haystackSet: Set<string>
): 'direct' | 'synonym' | null {
  let usedSynonym = false;
  for (const term of terms) {
    let best: 'direct' | 'synonym' | null = null;
    for (const alt of term.alternatives) {
      let altOk = true;
      let altSyn = false;
      for (const tok of alt) {
        const m = matchesSearchToken(tok, haystackTokens, haystackSet);
        if (!m) {
          altOk = false;
          break;
        }
        if (m === 'synonym') altSyn = true;
      }
      if (altOk) {
        if (!altSyn) {
          best = 'direct';
          break;
        }
        best = 'synonym';
      }
    }
    if (!best) return null;
    if (best === 'synonym') usedSynonym = true;
  }
  return usedSynonym ? 'synonym' : 'direct';
}

function hasDirectItemTokenHit(
  terms: CatalogQueryTerm[],
  itemTokens: string[],
  itemTokenSet: Set<string>
): boolean {
  for (const term of terms) {
    for (const alt of term.alternatives) {
      if (
        alt.length > 0 &&
        alt.every((tok) => matchesSearchToken(tok, itemTokens, itemTokenSet) === 'direct')
      ) {
        return true;
      }
    }
  }
  return false;
}

function scoreCatalogMatch(
  item: CatalogItem,
  queryNorm: string,
  queryTerms: CatalogQueryTerm[],
  usedSynonym: boolean
): number {
  const itemNorm = normalizeSearchQuotes(item.item);
  if (itemNorm === queryNorm) {
    return 10;
  }
  if (itemNorm.startsWith(queryNorm)) {
    return 9;
  }
  if (itemNorm.includes(queryNorm)) {
    return 8;
  }
  const itemTokens = tokenizeHaystackText(item.item);
  const itemTokenSet = new Set(itemTokens);
  const itemMatch = matchQueryTerms(queryTerms, itemTokens, itemTokenSet);
  if (itemMatch === 'direct') {
    return 7;
  }
  const directItemHit = hasDirectItemTokenHit(queryTerms, itemTokens, itemTokenSet);
  const displayLabel = formatCatalogDisplayCategory(item);
  let combinedMatch: 'direct' | 'synonym' | null = null;
  if (displayLabel) {
    const combinedTokens = tokenizeHaystackText(`${displayLabel} ${item.item}`);
    const combinedSet = new Set(combinedTokens);
    combinedMatch = matchQueryTerms(queryTerms, combinedTokens, combinedSet);
  }
  if (combinedMatch === 'direct') {
    return 6;
  }
  if (!usedSynonym) {
    return 5;
  }
  if (itemMatch === 'synonym') {
    return 4;
  }
  if (combinedMatch === 'synonym') {
    return directItemHit ? 3 : 2;
  }
  return directItemHit ? 1 : 0;
}

/**
 * Performs case-insensitive multi-token search across active catalog items,
 * normalizing smart apostrophes, possessives, hyphens, light plurals, and common
 * whole-token synonyms while ranking exact and direct item matches first.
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
  const trimmed = normalizeSearchQuotes(query);
  if (!trimmed) {
    return activeItems.slice(0, limit);
  }

  const queryTerms = parseQueryTerms(trimmed);
  if (queryTerms.length === 0) {
    return [];
  }

  const scored: Array<{ item: CatalogItem; score: number }> = [];

  for (const item of activeItems) {
    const pathParts =
      Array.isArray(item.path) && item.path.length > 0
        ? item.path
        : [item.sub1, item.sub2, item.sub3];
    const haystackText = [item.item, item.displayCategory, item.category, ...pathParts]
      .filter(Boolean)
      .join(' ');
    const haystackTokens = tokenizeHaystackText(haystackText);
    const haystackSet = new Set(haystackTokens);

    const match = matchQueryTerms(queryTerms, haystackTokens, haystackSet);
    if (match) {
      scored.push({
        item,
        score: scoreCatalogMatch(item, trimmed, queryTerms, match === 'synonym'),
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
