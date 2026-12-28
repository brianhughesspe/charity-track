import type { CpiPreviewItem, CpiPreviewResult } from '../shared/types';
import { computeCpiRatio, previewCpiUpdates } from '../shared/cpi';
import { round2 } from '../shared/validation';
import type { HttpFetcher } from './auth';
import {
  getCatalogItems,
  invalidateCatalogCache,
  type CacheLike,
} from './catalog';
import {
  TAB_NAMES,
  getActiveSpreadsheet,
  withScriptLock,
  type LockLike,
  type SpreadsheetLike,
} from './sheets';

const BLS_API_URL = 'https://api.bls.gov/publicAPI/v1/timeseries/data/';
const CPI_SERIES_ID = 'CUUR0000SA0';
const CPI_CACHE_TTL_SEC = 6 * 60 * 60; // Max Apps Script CacheService TTL is 6h

export interface BlsDeps {
  http?: HttpFetcher;
  cache?: CacheLike;
  ss?: SpreadsheetLike;
  getLock?: () => LockLike;
}

function defaultHttp(): HttpFetcher {
  return {
    fetch: (url, params) =>
      UrlFetchApp.fetch(url, params as GoogleAppsScript.URL_Fetch.URLFetchRequestOptions),
  };
}

function defaultCache(): CacheLike {
  return CacheService.getScriptCache();
}

export function previewCpiRefresh(
  baseYear: number,
  targetYear: number,
  excludeCategories: string[] = [],
  manualPct?: number | null,
  deps: BlsDeps = {}
): CpiPreviewResult {
  const ss = deps.ss ?? getActiveSpreadsheet();
  const cache = deps.cache ?? defaultCache();
  const catalog = getCatalogItems(false, ss, cache);

  if (manualPct !== undefined && manualPct !== null && !Number.isNaN(Number(manualPct))) {
    const pct = Number(manualPct);
    if (pct <= 0 || pct > 100) {
      return {
        ok: false,
        baseYear,
        targetYear,
        pctIncrease: 0,
        source: 'manual',
        affectedCount: 0,
        items: [],
        errorMessage: 'Manual CPI percentage must be between 0.01% and 100%.',
      };
    }
    const items = previewCpiUpdates(catalog, pct, excludeCategories);
    return {
      ok: true,
      baseYear,
      targetYear,
      pctIncrease: round2(pct),
      source: 'manual',
      affectedCount: items.length,
      items,
    };
  }

  if (baseYear < 2000 || targetYear <= baseYear || targetYear > 2100) {
    return {
      ok: false,
      baseYear,
      targetYear,
      pctIncrease: 0,
      source: 'bls',
      affectedCount: 0,
      items: [],
      errorMessage: 'Target year must be greater than base year.',
    };
  }

  const cacheKey = `bls_cpi_${baseYear}_${targetYear}`;
  let pctIncrease: number | null = null;
  const cachedPct = cache.get(cacheKey);
  if (cachedPct !== null) {
    const parsed = Number(cachedPct);
    if (Number.isFinite(parsed)) pctIncrease = parsed;
  }

  if (pctIncrease === null) {
    const http = deps.http ?? defaultHttp();
    try {
      const res = http.fetch(BLS_API_URL, {
        method: 'post',
        contentType: 'application/json',
        muteHttpExceptions: true,
        payload: JSON.stringify({
          seriesid: [CPI_SERIES_ID],
          startyear: String(baseYear),
          endyear: String(targetYear),
        }),
      });
      if (res.getResponseCode() !== 200) {
        return {
          ok: false,
          baseYear,
          targetYear,
          pctIncrease: 0,
          source: 'bls',
          affectedCount: 0,
          items: [],
          errorMessage:
            'BLS CPI-U API returned an error. Enter a manual CPI % override to preview updates.',
        };
      }
      const json = JSON.parse(res.getContentText()) as {
        status?: string;
        Results?: {
          series?: Array<{
            data?: Array<{ year: string; period: string; value: string }>;
          }>;
        };
      };
      if (json.status !== 'REQUEST_SUCCEEDED') {
        return {
          ok: false,
          baseYear,
          targetYear,
          pctIncrease: 0,
          source: 'bls',
          affectedCount: 0,
          items: [],
          errorMessage:
            'BLS CPI-U API rate-limited or did not return data. Enter a manual CPI % override instead.',
        };
      }
      const seriesData = json.Results?.series?.[0]?.data ?? [];
      const ratio = computeCpiRatio(seriesData, baseYear, targetYear);
      pctIncrease = round2((ratio - 1) * 100);
      cache.put(cacheKey, String(pctIncrease), CPI_CACHE_TTL_SEC);
    } catch (err) {
      return {
        ok: false,
        baseYear,
        targetYear,
        pctIncrease: 0,
        source: 'bls',
        affectedCount: 0,
        items: [],
        errorMessage: `BLS CPI-U lookup failed (${err instanceof Error ? err.message : 'network error'}). Enter a manual CPI % override instead.`,
      };
    }
  }

  if (pctIncrease <= 0) {
    return {
      ok: true,
      baseYear,
      targetYear,
      pctIncrease,
      source: 'bls',
      affectedCount: 0,
      items: [],
    };
  }

  const items = previewCpiUpdates(catalog, pctIncrease, excludeCategories);
  return {
    ok: true,
    baseYear,
    targetYear,
    pctIncrease,
    source: 'bls',
    affectedCount: items.length,
    items,
  };
}

export function applyCpiRefresh(
  items: CpiPreviewItem[],
  targetYear: number,
  deps: BlsDeps = {}
): { updatedCount: number } {
  if (!Array.isArray(items) || items.length === 0) {
    return { updatedCount: 0 };
  }
  if (!Number.isInteger(targetYear) || targetYear < 2000 || targetYear > 2100) {
    throw new Error('VALIDATION_ERROR: Invalid target year.');
  }
  const ss = deps.ss ?? getActiveSpreadsheet();
  const cache = deps.cache ?? defaultCache();

  return withScriptLock(
    () => {
      const sheet = ss.getSheetByName(TAB_NAMES.VALUATION_GUIDE);
      if (!sheet) throw new Error('NOT_FOUND: Valuation Guide tab not found.');

      const lastRow = sheet.getLastRow();
      if (lastRow <= 1) return { updatedCount: 0 };

      // Ensure headers J:M exist
      const headerRange = sheet.getRange(1, 10, 1, 4).getValues()[0];
      if (!headerRange[0]) {
        sheet
          .getRange(1, 10, 1, 4)
          .setValues([['Effective High', 'Effective Medium', 'Active', 'Last Updated']]);
      }

      // Bulk read J2:M once so we do only 2 bulk writes instead of O(N) Sheets API calls
      const numRows = lastRow - 1;
      const existingJK = sheet.getRange(2, 10, numRows, 2).getValues();
      const existingM = sheet.getRange(2, 13, numRows, 1).getValues();

      const tag = `cpi-${targetYear}`;
      let updatedCount = 0;
      for (const item of items) {
        if (!Number.isInteger(item.rowIndex) || item.rowIndex < 2 || item.rowIndex > lastRow) {
          continue;
        }
        const high = Number(item.proposedHigh);
        const med = Number(item.proposedMedium);
        if (!Number.isFinite(high) || high < 0 || !Number.isFinite(med) || med < 0) {
          continue;
        }
        const idx = item.rowIndex - 2;
        const curHigh = Number(existingJK[idx][0]) || 0;
        const curMed = Number(existingJK[idx][1]) || 0;
        const nextHigh = Math.max(curHigh, round2(high));
        const nextMed = Math.max(curMed, round2(med));
        if (nextHigh > curHigh || nextMed > curMed) {
          existingJK[idx][0] = nextHigh;
          existingJK[idx][1] = nextMed;
          existingM[idx][0] = tag;
          updatedCount++;
        }
      }

      if (updatedCount > 0) {
        sheet.getRange(2, 10, numRows, 2).setValues(existingJK);
        sheet.getRange(2, 13, numRows, 1).setValues(existingM);
        invalidateCatalogCache(cache);
      }
      return { updatedCount };
    },
    10000,
    deps.getLock
  );
}
