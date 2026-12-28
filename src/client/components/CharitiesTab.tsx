import { useMemo, useState } from 'preact/hooks';
import type { CharityRecord, DonationRecord } from '../../shared/types';
import { formatCurrency } from '../state';

interface CharitiesTabProps {
  charities: CharityRecord[];
  donations: DonationRecord[];
  onAddCharity: () => void;
  onEditCharity: (charity: CharityRecord) => void;
  onToggleArchive: (charity: CharityRecord) => void;
}

export function CharitiesTab({
  charities,
  donations,
  onAddCharity,
  onEditCharity,
  onToggleArchive,
}: CharitiesTabProps) {
  const [showArchived, setShowArchived] = useState(false);

  const totalsByCharity = useMemo(() => {
    const map = new Map<string, { total: number; count: number }>();
    for (const d of donations) {
      const cur = map.get(d.charityId) || { total: 0, count: 0 };
      cur.total += d.totalValue;
      cur.count += 1;
      map.set(d.charityId, cur);
    }
    return map;
  }, [donations]);

  const visible = charities.filter((c) => (showArchived ? true : !c.archived));

  return (
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <label class="inline-flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived((e.target as HTMLInputElement).checked)}
            class="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
          />
          Show archived charities
        </label>
        <button
          type="button"
          onClick={onAddCharity}
          class="rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white shadow-sm"
        >
          + Add Charity
        </button>
      </div>

      {visible.length === 0 ? (
        <div class="rounded-2xl bg-white border border-slate-200 p-10 text-center">
          <p class="text-sm font-medium text-slate-700">No charities saved yet.</p>
          <p class="text-xs text-slate-500 mt-1">
            Add a charity using the built-in IRS 501(c)(3) search or enter one manually.
          </p>
        </div>
      ) : (
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visible.map((c) => {
            const stats = totalsByCharity.get(c.charityId) || { total: 0, count: 0 };
            return (
              <div
                key={c.charityId}
                class={`rounded-2xl bg-white border p-5 shadow-sm flex flex-col justify-between gap-3 ${
                  c.archived ? 'border-slate-200 opacity-70' : 'border-slate-200'
                }`}
              >
                <div>
                  <div class="flex items-start justify-between gap-2">
                    <h3 class="text-sm font-bold text-slate-900">
                      {c.name}
                      {c.archived && (
                        <span class="ml-2 text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">
                          Archived
                        </span>
                      )}
                    </h3>
                    <span class="text-sm font-bold text-emerald-700 tabular-nums shrink-0">
                      {formatCurrency(stats.total)}
                    </span>
                  </div>
                  {c.ein && <div class="text-xs text-slate-500 mt-0.5">EIN: {c.ein}</div>}
                  {c.address && <div class="text-xs text-slate-600 mt-1">{c.address}</div>}
                </div>

                <div class="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                  <span class="text-slate-500">{stats.count} entries this year</span>
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onEditCharity(c)}
                      class="font-medium text-slate-600 hover:text-slate-900 px-2 py-1 rounded hover:bg-slate-100"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleArchive(c)}
                      class="font-medium text-slate-500 hover:text-slate-900 px-2 py-1 rounded hover:bg-slate-100"
                    >
                      {c.archived ? 'Restore' : 'Archive'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
