import { useEffect, useRef, useState } from 'preact/hooks';
import type { CharityRecord } from '../../shared/types';
import { IconChevronDown } from './Icons';

interface CharityMultiSelectProps {
  charities: CharityRecord[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}

const LISTBOX_ID = 'charity-filter-listbox';

export function CharityMultiSelect({
  charities,
  selectedIds,
  onChange,
}: CharityMultiSelectProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: Event) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onFocusOut = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null;
      if (next && containerRef.current && !containerRef.current.contains(next)) {
        setOpen(false);
      }
    };
    const node = containerRef.current;
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    node?.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      node?.removeEventListener('focusout', onFocusOut);
    };
  }, [open]);

  const toggleId = (id: string) => {
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter((x) => x !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  };

  let triggerLabel = 'All Charities';
  if (selectedIds.length === 1) {
    triggerLabel =
      charities.find((c) => c.charityId === selectedIds[0])?.name || '1 Charity';
  } else if (selectedIds.length > 1) {
    triggerLabel = `${selectedIds.length} Charities`;
  }

  return (
    <div ref={containerRef} class="relative w-full sm:flex-1 sm:min-w-[160px]">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={LISTBOX_ID}
        aria-label={`Filter by charities: ${triggerLabel}`}
        onClick={() => setOpen((v) => !v)}
        class="w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 transition"
      >
        <span class="truncate">{triggerLabel}</span>
        <IconChevronDown
          class={`w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div class="absolute left-0 right-0 sm:left-auto sm:right-0 sm:w-72 mt-1.5 z-[45] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg overflow-hidden">
          <div class="flex items-center justify-between px-3 py-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60">
            <span class="text-xs font-semibold text-slate-600 dark:text-slate-300">
              {selectedIds.length === 0
                ? 'All charities shown'
                : `${selectedIds.length} selected`}
            </span>
            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => onChange([])}
                class="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                Clear
              </button>
            )}
          </div>

          <div
            id={LISTBOX_ID}
            role="listbox"
            aria-label="Charities"
            aria-multiselectable="true"
            class="max-h-60 overflow-y-auto overscroll-contain py-1"
          >
            {charities.length === 0 ? (
              <div class="px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                No charities yet.
              </div>
            ) : (
              charities.map((c) => {
                const checked = selectedIds.includes(c.charityId);
                return (
                  <button
                    key={c.charityId}
                    type="button"
                    role="option"
                    aria-selected={checked}
                    onClick={() => toggleId(c.charityId)}
                    class={`w-full text-left px-3 py-2.5 text-xs flex items-center gap-2.5 transition ${
                      checked
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200 font-semibold'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      class={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition ${
                        checked
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                      }`}
                    >
                      {checked && (
                        <svg class="w-3 h-3" viewBox="0 0 16 16" fill="none">
                          <path
                            d="M3.5 8.5L6.5 11.5L12.5 4.5"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          />
                        </svg>
                      )}
                    </span>
                    <span class="truncate flex-1">{c.name}</span>
                    {c.archived && (
                      <span class="text-[10px] font-normal text-slate-400 dark:text-slate-500 shrink-0">
                        Archived
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
