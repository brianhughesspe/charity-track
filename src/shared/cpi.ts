import type { CatalogItem, CpiPreviewItem } from './types';
import { round2 } from './validation';

const MONTHLY_PERIOD_RE = /^M(0[1-9]|1[0-2])$/;

function computeYearAverage(
  series: Array<{ year: string; period: string; value: string }>,
  year: number
): number {
  const yearStr = String(year);
  let sum = 0;
  let count = 0;

  for (const row of series) {
    if (row.year !== yearStr || !MONTHLY_PERIOD_RE.test(row.period)) {
      continue;
    }
    const val = Number(row.value);
    if (Number.isFinite(val)) {
      sum += val;
      count += 1;
    }
  }

  if (count === 0) {
    throw new Error(`No monthly CPI-U data (M01-M12) found for year ${year}.`);
  }
  return sum / count;
}

/**
 * Computes the CPI-U annual average ratio (`targetYear / baseYear`) from BLS monthly rows (`M01`–`M12`).
 */
export function computeCpiRatio(
  series: Array<{ year: string; period: string; value: string }>,
  baseYear: number,
  targetYear: number
): number {
  const baseAvg = computeYearAverage(series, baseYear);
  if (baseAvg <= 0) {
    throw new Error(`Base year ${baseYear} CPI-U average must be greater than zero.`);
  }
  const targetAvg = computeYearAverage(series, targetYear);
  return targetAvg / baseAvg;
}

/**
 * Generates an upward-only preview of CPI-adjusted catalog valuations for active items,
 * skipping any categories listed in `excludeCategories` (case-insensitive).
 */
export function previewCpiUpdates(
  items: CatalogItem[],
  pctIncrease: number,
  excludeCategories: string[]
): CpiPreviewItem[] {
  const excluded = new Set(
    excludeCategories.map((c) => c.trim().toLowerCase()).filter(Boolean)
  );
  const multiplier = 1 + pctIncrease / 100;
  const previews: CpiPreviewItem[] = [];

  for (const item of items) {
    if (item.active === false) {
      continue;
    }
    if (excluded.has(item.category.trim().toLowerCase())) {
      continue;
    }

    const currentHigh = item.effectiveHigh;
    const currentMedium = item.effectiveMedium;
    const proposedHigh = Math.max(currentHigh, round2(currentHigh * multiplier));
    const proposedMedium = Math.max(currentMedium, round2(currentMedium * multiplier));

    if (proposedHigh > currentHigh || proposedMedium > currentMedium) {
      previews.push({
        rowIndex: item.rowIndex,
        category: item.category,
        item: item.item,
        currentHigh,
        proposedHigh,
        currentMedium,
        proposedMedium,
      });
    }
  }

  return previews;
}
