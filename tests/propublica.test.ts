import { describe, it, expect } from 'vitest';
import { getIrsCharityDetail, lookupIrsCharities } from '../src/server/propublica';
import type { CacheLike } from '../src/server/catalog';

class FakeCache implements CacheLike {
  map = new Map<string, string>();
  get(k: string) {
    return this.map.get(k) ?? null;
  }
  put(k: string, v: string) {
    this.map.set(k, v);
  }
  remove(k: string) {
    this.map.delete(k);
  }
}

describe('ProPublica 501(c)(3) proxy', () => {
  it('filters to subseccd === 3 only and zero-pads integer EINs', () => {
    const cache = new FakeCache();
    let fetchCount = 0;
    const http = {
      fetch: () => {
        fetchCount++;
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              organizations: [
                { ein: 41234567, name: 'Boston Food Bank', city: 'Boston', state: 'MA', subseccd: 3 },
                { ein: 991112222, name: 'Trade Assoc', city: 'Boston', state: 'MA', subseccd: 6 },
              ],
            }),
        };
      },
    };

    const res = lookupIrsCharities('Boston', 'MA', { http, cache });
    expect(res.ok).toBe(true);
    expect(res.results).toHaveLength(1);
    expect(res.results[0].ein).toBe('04-1234567');
    expect(res.results[0].rawEin).toBe('041234567');

    // Second identical call served from cache
    lookupIrsCharities('Boston', 'MA', { http, cache });
    expect(fetchCount).toBe(1);
  });

  it('returns graceful fallback on network error or 5xx', () => {
    const cache = new FakeCache();
    const res = lookupIrsCharities('Salvation Army', '', {
      cache,
      http: {
        fetch: () => ({ getResponseCode: () => 503, getContentText: () => 'unavailable' }),
      },
    });
    expect(res.ok).toBe(false);
    expect(res.results).toEqual([]);
    expect(res.fallbackMessage).toMatch(/manually/i);
  });

  it('loads organization detail with full address and zero-padded EIN', () => {
    const cache = new FakeCache();
    const res = getIrsCharityDetail('41234567', {
      cache,
      http: {
        fetch: () => ({
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              organization: {
                ein: 41234567,
                name: 'Boston Food Bank',
                address: '70 South Bay Ave',
                city: 'Boston',
                state: 'MA',
                zipcode: '02118',
              },
            }),
        }),
      },
    });
    expect(res.ok).toBe(true);
    expect(res.detail?.ein).toBe('04-1234567');
    expect(res.detail?.fullAddress).toBe('70 South Bay Ave, Boston, MA 02118');
  });
});
