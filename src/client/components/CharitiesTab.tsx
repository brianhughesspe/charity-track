import { useMemo, useState } from 'preact/hooks';
import type { CharityRecord, DonationRecord } from '../../shared/types';
import { formatCurrency, sortCharitiesAlpha } from '../state';
import { ui } from '../ui';
import { IconEdit, IconPlus } from './Icons';
import { Switch } from './Switch';

interface CharitiesTabProps {
  charities: CharityRecord[];
  donations: DonationRecord[];
  onAddCharity: () => void;
  onDonateCharity: (charity: CharityRecord) => void;
  onEditCharity: (charity: CharityRecord) => void;
  onToggleArchive: (charity: CharityRecord) => void;
}

export function CharitiesTab({
  charities,
  donations,
  onAddCharity,
  onDonateCharity,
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

  const visible = useMemo(
    () => sortCharitiesAlpha(charities.filter((c) => (showArchived ? true : !c.archived))),
    [charities, showArchived]
  );

  return (
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="inline-flex items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-300">
          <Switch checked={showArchived} onChange={setShowArchived} label="Show archived charities" />
          <span>Show archived charities</span>
        </div>
        <button type="button" onClick={onAddCharity} class={`${ui.btnPrimary} !py-2 !text-xs`}>
          + Add Charity
        </button>
      </div>

      {visible.length === 0 ? (
        <div class={`${ui.card} p-10 text-center`}>
          <p class="text-sm font-medium text-slate-700 dark:text-slate-200">No charities saved yet.</p>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">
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
                class={`${ui.card} p-5 flex flex-col justify-between gap-3 ${
                  c.archived ? 'opacity-65' : ''
                }`}
              >
                <div>
                  <div class="flex items-start justify-between gap-2">
                    <h3 class="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {c.name}
                      {c.archived && (
                        <span class="ml-2 text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                          Archived
                        </span>
                      )}
                    </h3>
                    <span class={`text-sm font-bold ${ui.textAccent} tabular-nums shrink-0`}>
                      {formatCurrency(stats.total)}
                    </span>
                  </div>
                  {c.ein && (
                    <div class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">EIN: {c.ein}</div>
                  )}
                  {c.address && (
                    <div class="text-xs text-slate-600 dark:text-slate-300 mt-1">{c.address}</div>
                  )}
                </div>

                <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <span class={ui.textMuted}>{stats.count} entries this year</span>
                  <div class="flex items-center gap-1 shrink-0">
                    {!c.archived && (
                      <button
                        type="button"
                        onClick={() => onDonateCharity(c)}
                        class="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 transition"
                      >
                        <IconPlus class="w-3.5 h-3.5" />
                        <span>Donate</span>
                      </button>
                    )}
                    <button type="button" onClick={() => onEditCharity(c)} class={ui.btnGhost}>
                      <IconEdit />
                      <span>Edit</span>
                    </button>
                    <button type="button" onClick={() => onToggleArchive(c)} class={ui.btnGhost}>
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
