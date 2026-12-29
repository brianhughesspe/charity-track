import type { CatalogItem, CatalogTreeNode } from './types';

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
  const segments =
    Array.isArray(item.path) && item.path.length > 0
      ? collapseSegments(item.path)
      : normalizeCatalogPath(item.category, item.sub1, item.sub2, item.sub3);
  return segments.join(' › ');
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
    return 4;
  }
  if (itemLower.startsWith(queryLower)) {
    return 3;
  }
  if (itemLower.includes(queryLower)) {
    return 2;
  }
  if (tokens.every((t) => itemLower.includes(t))) {
    return 1;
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
    const haystack = [item.item, item.category, ...pathParts]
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
