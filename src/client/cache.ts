import type {
  AuthMeResponse,
  CatalogItem,
  CharityRecord,
  DonationRecord,
} from '../shared/types';

export interface CachedWorkspace {
  me: AuthMeResponse;
  availableYears: number[];
  charities: CharityRecord[];
  donations: DonationRecord[];
  lastSelectedYear?: number;
}

export interface CachedCatalog {
  hash: string;
  items: CatalogItem[];
}

const PREFIX = 'charitytrack_cache_v2_';
const WORKSPACE_KEY = `${PREFIX}workspace`;
const CATALOG_KEY = `${PREFIX}catalog`;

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
  getWorkspace: (): CachedWorkspace | null => readJson<CachedWorkspace>(WORKSPACE_KEY),
  setWorkspace: (ws: CachedWorkspace): void => writeJson(WORKSPACE_KEY, ws),

  getCatalog: (): CachedCatalog | null => readJson<CachedCatalog>(CATALOG_KEY),
  setCatalog: (cat: CachedCatalog): void => writeJson(CATALOG_KEY, cat),

  clearAll: (): void => {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith(PREFIX) || k.startsWith('charitytrack_cache_v1_'))) {
          toRemove.push(k);
        }
      }
      for (const k of toRemove) localStorage.removeItem(k);
    } catch {
      // ignore
    }
  },
};
