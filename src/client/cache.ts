import type { AuthMeResponse, CatalogItem, YearDonationsResponse } from '../shared/types';

const PREFIX = 'charitytrack_cache_v1_';
const ME_KEY = `${PREFIX}me`;
const CATALOG_KEY = `${PREFIX}catalog`;

function yearKey(userId: string, taxYear: number): string {
  return `${PREFIX}year_${userId}_${taxYear}`;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota exceeded or storage blocked — silently skip cache write
  }
}

export const clientCache = {
  getMe: (): AuthMeResponse | null => readJson<AuthMeResponse>(ME_KEY),
  setMe: (me: AuthMeResponse): void => writeJson(ME_KEY, me),

  getYear: (userId: string, taxYear: number): YearDonationsResponse | null =>
    readJson<YearDonationsResponse>(yearKey(userId, taxYear)),
  setYear: (userId: string, data: YearDonationsResponse): void =>
    writeJson(yearKey(userId, data.taxYear), data),

  getCatalog: (): CatalogItem[] | null => readJson<CatalogItem[]>(CATALOG_KEY),
  setCatalog: (items: CatalogItem[]): void => writeJson(CATALOG_KEY, items),

  clearAll: (): void => {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(PREFIX)) toRemove.push(k);
      }
      for (const k of toRemove) localStorage.removeItem(k);
    } catch {
      // ignore
    }
  },
};
