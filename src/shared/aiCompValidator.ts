import type { CatalogItem } from './types';

export interface AiCompProposal {
  rowIndex: number;
  proposedHigh: number;
  proposedMedium: number;
  rationale: string;
  sources: string[];
}

export interface ValidatedAiComp {
  rowIndex: number;
  item: string;
  currentHigh: number;
  proposedHigh: number;
  effectiveHigh: number;
  currentMedium: number;
  proposedMedium: number;
  effectiveMedium: number;
  flagged: boolean;
  flagReason?: string;
  approved: boolean;
  rationale: string;
  sources: string[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isValidPositiveNumber(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

export function validateAiCompProposals(
  current: CatalogItem[],
  proposals: AiCompProposal[]
): ValidatedAiComp[] {
  const byRow = new Map<number, CatalogItem>();
  for (const item of current) {
    byRow.set(item.rowIndex, item);
  }

  const results: ValidatedAiComp[] = [];
  for (const p of proposals) {
    if (!Number.isInteger(p.rowIndex) || p.rowIndex < 2) continue;
    if (!isValidPositiveNumber(p.proposedHigh) || !isValidPositiveNumber(p.proposedMedium)) {
      continue;
    }
    const rationale = typeof p.rationale === 'string' ? p.rationale.trim() : '';
    if (!rationale) continue;

    const existing = byRow.get(p.rowIndex);
    if (!existing) continue;

    const currentHigh = round2(existing.effectiveHigh ?? existing.highValue ?? 0);
    const currentMedium = round2(existing.effectiveMedium ?? existing.mediumValue ?? 0);
    const proposedHigh = round2(p.proposedHigh);
    const proposedMedium = round2(p.proposedMedium);

    const effectiveHigh = round2(Math.max(currentHigh, proposedHigh));
    const effectiveMedium = round2(Math.max(currentMedium, proposedMedium));

    const highJumpedOver50 = currentHigh > 0 && proposedHigh > currentHigh * 1.5;
    const mediumJumpedOver50 = currentMedium > 0 && proposedMedium > currentMedium * 1.5;
    const flagged = highJumpedOver50 || mediumJumpedOver50;

    const sources = Array.isArray(p.sources)
      ? p.sources.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim())
      : [];

    const entry: ValidatedAiComp = {
      rowIndex: p.rowIndex,
      item: existing.item,
      currentHigh,
      proposedHigh,
      effectiveHigh,
      currentMedium,
      proposedMedium,
      effectiveMedium,
      flagged,
      approved: false,
      rationale,
      sources,
    };
    if (flagged) {
      entry.flagReason = 'Jump exceeds 50% threshold';
    }

    results.push(entry);
  }

  return results;
}

export function canApplyComp(entry: ValidatedAiComp): boolean {
  return (
    entry.approved === true &&
    Number.isFinite(entry.effectiveHigh) &&
    entry.effectiveHigh > 0 &&
    Number.isFinite(entry.effectiveMedium) &&
    entry.effectiveMedium > 0
  );
}

export function filterApprovableComps(entries: ValidatedAiComp[]): {
  toApply: ValidatedAiComp[];
  blocked: ValidatedAiComp[];
} {
  const toApply: ValidatedAiComp[] = [];
  const blocked: ValidatedAiComp[] = [];

  for (const entry of entries) {
    if (canApplyComp(entry)) {
      toApply.push(entry);
    } else {
      blocked.push(entry);
    }
  }

  return { toApply, blocked };
}
