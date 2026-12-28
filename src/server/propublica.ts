import type { IrsCharityDetail, IrsCharitySummary, IrsLookupResponse } from '../shared/types';
import { formatEin } from '../shared/ein';
import type { HttpFetcher } from './auth';
import type { CacheLike } from './catalog';

const PROPUBLICA_BASE = 'https://projects.propublica.org/nonprofits/api/v2';
const CACHE_TTL_6H = 6 * 60 * 60; // Apps Script CacheService max TTL is 21,600s (6 hours)

export interface ProPublicaDeps {
  http?: HttpFetcher;
  cache?: CacheLike;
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

export function lookupIrsCharities(
  query: string,
  state?: string,
  deps: ProPublicaDeps = {}
): IrsLookupResponse {
  const trimmed = (query || '').trim();
  if (trimmed.length < 2) {
    return { ok: true, results: [] };
  }
  const cleanState = (state || '').trim().toUpperCase().slice(0, 2);
  const cacheKey = `pp_s_${cleanState}_${trimmed.toLowerCase().slice(0, 80)}`;
  const cache = deps.cache ?? defaultCache();
  const cached = cache.get(cacheKey);
  if (cached) {
    try {
      return { ok: true, results: JSON.parse(cached) as IrsCharitySummary[] };
    } catch {
      // ignore corrupted cache
    }
  }

  const http = deps.http ?? defaultHttp();
  let url = `${PROPUBLICA_BASE}/search.json?q=${encodeURIComponent(trimmed)}`;
  if (cleanState) {
    url += `&state%5Bid%5D=${encodeURIComponent(cleanState)}`;
  }

  try {
    const res = http.fetch(url, { method: 'get', muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) {
      return {
        ok: false,
        results: [],
        fallbackMessage:
          'IRS 501(c)(3) lookup is temporarily unavailable. You can still enter charity details manually.',
      };
    }
    const json = JSON.parse(res.getContentText()) as {
      organizations?: Array<{
        ein?: number | string;
        name?: string;
        city?: string;
        state?: string;
        subseccd?: number;
        ntee_code?: string;
      }>;
    };
    const orgs = Array.isArray(json.organizations) ? json.organizations : [];
    const results: IrsCharitySummary[] = [];
    for (const org of orgs) {
      if (Number(org.subseccd) !== 3) continue; // Strictly 501(c)(3)
      const formatted = formatEin(org.ein);
      if (!formatted) continue;
      results.push({
        ein: formatted,
        rawEin: formatted.replace('-', ''),
        name: String(org.name || '').trim(),
        city: String(org.city || '').trim(),
        state: String(org.state || '').trim(),
        nteeCode: String(org.ntee_code || '').trim(),
      });
      if (results.length >= 20) break;
    }

    try {
      cache.put(cacheKey, JSON.stringify(results), CACHE_TTL_6H);
    } catch {
      // Best-effort cache; never fail live IRS response
    }
    return { ok: true, results };
  } catch {
    return {
      ok: false,
      results: [],
      fallbackMessage:
        'IRS 501(c)(3) lookup could not be reached right now. You can still enter charity details manually.',
    };
  }
}

export function getIrsCharityDetail(
  rawEin: string,
  deps: ProPublicaDeps = {}
): { ok: boolean; detail?: IrsCharityDetail; fallbackMessage?: string } {
  const formatted = formatEin(rawEin);
  if (!formatted) {
    return { ok: false, fallbackMessage: 'Invalid EIN format.' };
  }
  const digits = formatted.replace('-', '');
  const cacheKey = `pp_d_${digits}`;
  const cache = deps.cache ?? defaultCache();
  const cached = cache.get(cacheKey);
  if (cached) {
    try {
      return { ok: true, detail: JSON.parse(cached) as IrsCharityDetail };
    } catch {
      // ignore
    }
  }

  const http = deps.http ?? defaultHttp();
  try {
    const res = http.fetch(`${PROPUBLICA_BASE}/organizations/${digits}.json`, {
      method: 'get',
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) {
      return {
        ok: false,
        fallbackMessage: 'Could not load full IRS address. You can enter the address manually.',
      };
    }
    const json = JSON.parse(res.getContentText()) as {
      organization?: {
        ein?: number | string;
        name?: string;
        address?: string;
        city?: string;
        state?: string;
        zipcode?: string;
      };
    };
    const org = json.organization;
    if (!org) {
      return { ok: false, fallbackMessage: 'Organization details not found.' };
    }
    const address = String(org.address || '').trim();
    const city = String(org.city || '').trim();
    const state = String(org.state || '').trim();
    const zipcode = String(org.zipcode || '').trim();
    const cityStateZip = [city, [state, zipcode].filter(Boolean).join(' ')]
      .filter(Boolean)
      .join(', ');
    const fullAddress = [address, cityStateZip].filter(Boolean).join(', ');

    const detail: IrsCharityDetail = {
      ein: formatted,
      name: String(org.name || '').trim(),
      address,
      city,
      state,
      zipcode,
      fullAddress,
    };
    try {
      cache.put(cacheKey, JSON.stringify(detail), CACHE_TTL_6H);
    } catch {
      // Best-effort cache; never fail live IRS response
    }
    return { ok: true, detail };
  } catch {
    return {
      ok: false,
      fallbackMessage: 'Could not reach IRS lookup right now. You can enter the address manually.',
    };
  }
}
