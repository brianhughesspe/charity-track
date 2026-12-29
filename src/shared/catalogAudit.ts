import type { CatalogItem } from './types';
import { formatCatalogDisplayCategory } from './catalogTree';
import { round2, sanitizeSheetCell } from './validation';

export type CatalogAuditMode = 'restructure' | 'annual';

export type CatalogAuditAction =
  | {
      action: 'keep';
      sourceRowIndex: number;
      category: string;
      sub1: string;
      sub2: string;
      displayCategory: string;
      item: string;
      highValue: number;
      mediumValue: number;
      rationale?: string;
      approved?: boolean;
    }
  | {
      action: 'merge';
      sourceRowIndices: number[];
      category: string;
      sub1: string;
      sub2: string;
      displayCategory: string;
      item: string;
      highValue: number;
      mediumValue: number;
      rationale: string;
      approved?: boolean;
    }
  | {
      action: 'retire';
      sourceRowIndex: number;
      reason: string;
      approved?: boolean;
    }
  | {
      action: 'add';
      category: string;
      sub1: string;
      sub2: string;
      displayCategory: string;
      item: string;
      highValue: number;
      mediumValue: number;
      rationale: string;
      approved?: boolean;
    };

export interface CatalogAuditPlan {
  version: 1;
  mode: CatalogAuditMode;
  generatedAt: string;
  sourceRowCount: number;
  sourceChecksum: string;
  actions: CatalogAuditAction[];
}

export interface AuditIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  actionIndex?: number;
  sourceRowIndex?: number;
}

export interface FlaggedAuditEntry {
  actionIndex: number;
  action: CatalogAuditAction['action'];
  label: string;
  reasons: string[];
  approved: boolean;
  sourceRowIndices: number[];
  highValue?: number;
  baselineHigh?: number;
}

export interface CatalogAuditValidationResult {
  ok: boolean;
  errors: AuditIssue[];
  warnings: AuditIssue[];
  flaggedEntries: FlaggedAuditEntry[];
  stats: {
    sourceTotalCount: number;
    sourceActiveCount: number;
    resultingActiveCount: number;
    keptCount: number;
    renamedOrMovedCount: number;
    mergedActionCount: number;
    mergedSourceCount: number;
    retiredCount: number;
    addedCount: number;
    flaggedCount: number;
    unapprovedFlaggedCount: number;
  };
}

export interface RestructuredSheetRow {
  rowNumber: number;
  category: string;
  sub1: string;
  sub2: string;
  sub3: string;
  item: string;
  highValue: number | '';
  mediumValue: number | '';
  high2025: number;
  medium2025: number;
  effectiveHighFormula: string;
  effectiveMediumFormula: string;
  active: boolean;
  lastUpdated: string;
  displayCategory: string;
}

export const TARGET_TOP_CATEGORIES: readonly string[] = [
  'Appliances & Housekeeping',
  'Automotive',
  'Baby & Kids Gear',
  'Bedding & Linens',
  'Books, Movies & Music',
  'Clothing & Accessories',
  'Computers & Office',
  'Electronics',
  'Furniture & Home Decor',
  'Health & Beauty',
  'Kitchen & Dining',
  'Lawn, Garden & Patio',
  'Luggage & Bags',
  'Musical Instruments',
  'Pet Supplies',
  'Sporting Goods',
  'Tools & Hardware',
  'Toys, Hobbies & Gaming',
] as const;

export const LEVEL3_ALLOWED_CATEGORIES: readonly string[] = ['Clothing & Accessories'] as const;

export const FRAGMENT_ITEM_NAMES: readonly string[] = [
  'queen',
  'king',
  'twin',
  'full',
  'small',
  'medium',
  'large',
  'flannel',
  'leather',
  'cotton',
  'two-piece',
  'bra',
  'tank',
  'regular',
  'standard',
  'deluxe',
] as const;

const SHEET_HEADERS: readonly string[] = [
  'Category',
  'Subcategory 1',
  'Subcategory 2',
  'Subcategory 3',
  'Item',
  'High Value',
  'Medium Value',
  '2025 High',
  '2025 Medium',
  'Effective High',
  'Effective Medium',
  'Active',
  'Last Updated',
  'Display Category',
] as const;

const TARGET_TOP_CATEGORY_SET = new Set(TARGET_TOP_CATEGORIES.map((c) => c.toLowerCase()));
const LEVEL3_ALLOWED_SET = new Set(LEVEL3_ALLOWED_CATEGORIES.map((c) => c.toLowerCase()));
const FRAGMENT_ITEM_SET = new Set(FRAGMENT_ITEM_NAMES);

const MIN_FMV = 0.5;
const MAX_FMV = 5000;
const FLAG_HIGH_DOLLAR_THRESHOLD = 250;
const FLAG_SWING_RATIO_THRESHOLD = 0.5;

function fnv1aFeed(acc: number, value: string): number {
  let hash = acc >>> 0;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  hash ^= 0x1f;
  return Math.imul(hash, 16777619) >>> 0;
}

function trimStr(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function compareCaseInsensitive(a: string, b: string): number {
  const al = a.toLowerCase();
  const bl = b.toLowerCase();
  if (al < bl) return -1;
  if (al > bl) return 1;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Computes a deterministic checksum over live Valuation Guide items so apply gates
 * detect any out-of-band sheet edit between plan generation and apply.
 */
export function computeSourceChecksum(items: CatalogItem[]): string {
  const sorted = [...items].sort((a, b) => a.rowIndex - b.rowIndex);
  let acc = 2166136261;
  for (const item of sorted) {
    const fields = [
      String(item.rowIndex),
      item.category,
      item.sub1,
      item.sub2,
      item.sub3,
      item.displayCategory,
      item.item,
      item.highValue === null ? '' : String(item.highValue),
      item.mediumValue === null ? '' : String(item.mediumValue),
      item.high2025 === null ? '' : String(item.high2025),
      item.medium2025 === null ? '' : String(item.medium2025),
      String(item.effectiveHigh),
      String(item.effectiveMedium),
      item.active ? '1' : '0',
      item.lastUpdated,
    ];
    for (const f of fields) {
      acc = fnv1aFeed(acc, f);
    }
  }
  return `cs-v1:${sorted.length}:${(acc >>> 0).toString(16).padStart(8, '0')}`;
}

type ActiveCandidateAction = Extract<CatalogAuditAction, { action: 'keep' | 'merge' | 'add' }>;

interface ResultingEntry {
  actionIndex: number | null;
  category: string;
  sub1: string;
  sub2: string;
  displayCategory: string;
  item: string;
  highValue: number;
  mediumValue: number;
  origHigh: number | '';
  origMedium: number | '';
}

function validateActiveRowFields(
  act: ActiveCandidateAction,
  actionIndex: number,
  sourceRowIndices: number[],
  baselineHigh: number | undefined,
  errors: AuditIssue[],
  warnings: AuditIssue[],
  flaggedEntries: FlaggedAuditEntry[]
): void {
  const category = trimStr(act.category);
  const sub1 = trimStr(act.sub1);
  const sub2 = trimStr(act.sub2);
  const displayCategory = trimStr(act.displayCategory);
  const item = trimStr(act.item);
  const rawSub3 = (act as unknown as { sub3?: unknown }).sub3;

  if (typeof rawSub3 === 'string' && rawSub3.trim() !== '') {
    errors.push({
      severity: 'error',
      code: 'SUB3_NOT_ALLOWED',
      message: `Action #${actionIndex}: Level 4 (sub3="${rawSub3.trim()}") is not permitted.`,
      actionIndex,
    });
  }

  if (!category) {
    errors.push({
      severity: 'error',
      code: 'MISSING_CATEGORY',
      message: `Action #${actionIndex}: category must be non-empty.`,
      actionIndex,
    });
  } else if (!TARGET_TOP_CATEGORY_SET.has(category.toLowerCase())) {
    warnings.push({
      severity: 'warning',
      code: 'NON_TARGET_CATEGORY',
      message: `Action #${actionIndex}: category "${category}" is outside the 18 target top-level categories.`,
      actionIndex,
    });
  }

  if (!displayCategory) {
    errors.push({
      severity: 'error',
      code: 'MISSING_DISPLAY_CATEGORY',
      message: `Action #${actionIndex}: displayCategory must be non-empty.`,
      actionIndex,
    });
  }

  if (!item) {
    errors.push({
      severity: 'error',
      code: 'MISSING_ITEM',
      message: `Action #${actionIndex}: item must be non-empty.`,
      actionIndex,
    });
  }

  if (sub1 && category && sub1.toLowerCase() === category.toLowerCase()) {
    errors.push({
      severity: 'error',
      code: 'ADJACENT_REPEAT_SUB1',
      message: `Action #${actionIndex}: sub1 "${sub1}" cannot repeat category "${category}".`,
      actionIndex,
    });
  }

  if (sub2 && !sub1) {
    errors.push({
      severity: 'error',
      code: 'SUB2_WITHOUT_SUB1',
      message: `Action #${actionIndex}: sub2 "${sub2}" requires a non-empty sub1.`,
      actionIndex,
    });
  }

  if (sub2 && sub1 && sub2.toLowerCase() === sub1.toLowerCase()) {
    errors.push({
      severity: 'error',
      code: 'ADJACENT_REPEAT_SUB2',
      message: `Action #${actionIndex}: sub2 "${sub2}" cannot repeat sub1 "${sub1}".`,
      actionIndex,
    });
  }

  if (sub2 && category && !LEVEL3_ALLOWED_SET.has(category.toLowerCase())) {
    errors.push({
      severity: 'error',
      code: 'SUB2_CATEGORY_NOT_ALLOWED',
      message: `Action #${actionIndex}: sub2 "${sub2}" is only allowed under ${LEVEL3_ALLOWED_CATEGORIES.join(', ')} (got "${category}").`,
      actionIndex,
    });
  }

  const fmvValid = Number.isFinite(act.highValue) && Number.isFinite(act.mediumValue);
  if (!fmvValid) {
    errors.push({
      severity: 'error',
      code: 'FMV_NOT_FINITE',
      message: `Action #${actionIndex} ("${item || '(blank)'}"): highValue and mediumValue must be finite numbers.`,
      actionIndex,
    });
  } else {
    if (act.mediumValue < MIN_FMV) {
      errors.push({
        severity: 'error',
        code: 'FMV_MEDIUM_TOO_LOW',
        message: `Action #${actionIndex} ("${item}"): mediumValue (${act.mediumValue}) must be >= $${MIN_FMV.toFixed(2)}.`,
        actionIndex,
      });
    }
    if (act.highValue < act.mediumValue) {
      errors.push({
        severity: 'error',
        code: 'FMV_HIGH_BELOW_MEDIUM',
        message: `Action #${actionIndex} ("${item}"): highValue (${act.highValue}) must be >= mediumValue (${act.mediumValue}).`,
        actionIndex,
      });
    }
    if (act.highValue > MAX_FMV) {
      errors.push({
        severity: 'error',
        code: 'FMV_HIGH_TOO_HIGH',
        message: `Action #${actionIndex} ("${item}"): highValue (${act.highValue}) exceeds $${MAX_FMV}.`,
        actionIndex,
      });
    }
  }

  const reasons: string[] = [];
  if (fmvValid && act.highValue > FLAG_HIGH_DOLLAR_THRESHOLD) {
    reasons.push(`High FMV $${round2(act.highValue).toFixed(2)} exceeds $${FLAG_HIGH_DOLLAR_THRESHOLD}`);
  }
  if (fmvValid && baselineHigh !== undefined && baselineHigh > 0) {
    const swingRatio = Math.abs(act.highValue - baselineHigh) / baselineHigh;
    if (swingRatio > FLAG_SWING_RATIO_THRESHOLD) {
      reasons.push(
        `High FMV changed by ${Math.round(swingRatio * 100)}% ($${round2(baselineHigh).toFixed(2)} -> $${round2(act.highValue).toFixed(2)})`
      );
    }
  }
  if (item && FRAGMENT_ITEM_SET.has(item.toLowerCase())) {
    const msg = `Unqualified fragment item name "${item}"`;
    warnings.push({
      severity: 'warning',
      code: 'FRAGMENT_ITEM_NAME',
      message: `Action #${actionIndex}: ${msg}.`,
      actionIndex,
    });
    reasons.push(msg);
  }

  if (reasons.length > 0) {
    flaggedEntries.push({
      actionIndex,
      action: act.action,
      label: displayCategory ? `${displayCategory} › ${item || '(blank)'}` : item || '(blank)',
      reasons,
      approved: act.approved === true,
      sourceRowIndices,
      highValue: fmvValid ? act.highValue : undefined,
      baselineHigh,
    });
  }
}

function isKeepModified(src: CatalogItem, act: Extract<CatalogAuditAction, { action: 'keep' }>): boolean {
  return (
    src.category.trim() !== trimStr(act.category) ||
    src.sub1.trim() !== trimStr(act.sub1) ||
    src.sub2.trim() !== trimStr(act.sub2) ||
    src.displayCategory.trim() !== trimStr(act.displayCategory) ||
    src.item.trim() !== trimStr(act.item) ||
    round2(src.effectiveHigh) !== round2(act.highValue) ||
    round2(src.effectiveMedium) !== round2(act.mediumValue)
  );
}

/**
 * Validates a CatalogAuditPlan deterministically against live source items.
 */
export function validateCatalogAuditPlan(
  sourceItems: CatalogItem[],
  plan: CatalogAuditPlan
): CatalogAuditValidationResult {
  const errors: AuditIssue[] = [];
  const warnings: AuditIssue[] = [];
  const flaggedEntries: FlaggedAuditEntry[] = [];

  if (plan.version !== 1) {
    errors.push({
      severity: 'error',
      code: 'INVALID_PLAN_VERSION',
      message: `Unsupported plan version "${String(plan.version)}"; expected 1.`,
    });
  }
  if (plan.mode !== 'restructure' && plan.mode !== 'annual') {
    errors.push({
      severity: 'error',
      code: 'INVALID_PLAN_MODE',
      message: `Unsupported plan mode "${String(plan.mode)}"; expected "restructure" or "annual".`,
    });
  }

  const sourceByRow = new Map<number, CatalogItem>();
  for (const src of sourceItems) {
    sourceByRow.set(src.rowIndex, src);
  }

  const seenSourceRows = new Map<number, number>();
  const activeResultingKeys = new Map<
    string,
    Array<{ actionIndex: number | null; displayCategory: string; item: string; sourceRowIndex?: number }>
  >();

  let keptCount = 0;
  let renamedOrMovedCount = 0;
  let mergedActionCount = 0;
  let mergedSourceCount = 0;
  let retiredCount = 0;
  let addedCount = 0;

  const actions = Array.isArray(plan.actions) ? plan.actions : [];

  const registerSourceRow = (rowIdx: number, actionIndex: number): CatalogItem | undefined => {
    const src = sourceByRow.get(rowIdx);
    if (!src) {
      errors.push({
        severity: 'error',
        code: 'UNKNOWN_SOURCE_ROW',
        message: `Action #${actionIndex}: sourceRowIndex ${rowIdx} does not exist in sourceItems.`,
        actionIndex,
        sourceRowIndex: rowIdx,
      });
    }
    const prevAction = seenSourceRows.get(rowIdx);
    if (prevAction !== undefined) {
      errors.push({
        severity: 'error',
        code: 'DUPLICATE_SOURCE_ROW',
        message: `Action #${actionIndex}: sourceRowIndex ${rowIdx} was already referenced by action #${prevAction}.`,
        actionIndex,
        sourceRowIndex: rowIdx,
      });
    } else {
      seenSourceRows.set(rowIdx, actionIndex);
    }
    return src;
  };

  const recordActiveKey = (
    displayCategory: string,
    item: string,
    actionIndex: number | null,
    sourceRowIndex?: number
  ) => {
    const dc = displayCategory.trim();
    const it = item.trim();
    if (!dc || !it) return;
    const key = `${dc.toLowerCase()}|${it.toLowerCase()}`;
    const list = activeResultingKeys.get(key) ?? [];
    list.push({ actionIndex, displayCategory: dc, item: it, sourceRowIndex });
    activeResultingKeys.set(key, list);
  };

  for (let i = 0; i < actions.length; i++) {
    const act = actions[i];
    if (!act || typeof act !== 'object') {
      errors.push({
        severity: 'error',
        code: 'INVALID_ACTION',
        message: `Action #${i}: invalid action entry.`,
        actionIndex: i,
      });
      continue;
    }

    if (act.action === 'keep') {
      keptCount++;
      const src = registerSourceRow(act.sourceRowIndex, i);
      if (src && isKeepModified(src, act)) {
        renamedOrMovedCount++;
      }
      validateActiveRowFields(
        act,
        i,
        [act.sourceRowIndex],
        src?.effectiveHigh,
        errors,
        warnings,
        flaggedEntries
      );
      recordActiveKey(act.displayCategory, act.item, i, act.sourceRowIndex);
    } else if (act.action === 'merge') {
      mergedActionCount++;
      const indices = Array.isArray(act.sourceRowIndices) ? act.sourceRowIndices : [];
      mergedSourceCount += indices.length;
      if (indices.length < 2) {
        errors.push({
          severity: 'error',
          code: 'MERGE_TOO_FEW_SOURCES',
          message: `Action #${i}: merge requires at least 2 sourceRowIndices (got ${indices.length}).`,
          actionIndex: i,
        });
      }
      const matchedSources: CatalogItem[] = [];
      for (const rowIdx of indices) {
        const src = registerSourceRow(rowIdx, i);
        if (src) matchedSources.push(src);
      }
      const baselineHigh =
        matchedSources.length > 0
          ? Math.max(...matchedSources.map((s) => s.effectiveHigh))
          : undefined;
      validateActiveRowFields(
        act,
        i,
        indices,
        baselineHigh,
        errors,
        warnings,
        flaggedEntries
      );
      recordActiveKey(act.displayCategory, act.item, i);
    } else if (act.action === 'retire') {
      retiredCount++;
      registerSourceRow(act.sourceRowIndex, i);
      if (!trimStr(act.reason)) {
        warnings.push({
          severity: 'warning',
          code: 'EMPTY_RETIRE_REASON',
          message: `Action #${i}: retire action for row ${act.sourceRowIndex} has an empty reason.`,
          actionIndex: i,
          sourceRowIndex: act.sourceRowIndex,
        });
      }
    } else if (act.action === 'add') {
      addedCount++;
      validateActiveRowFields(act, i, [], undefined, errors, warnings, flaggedEntries);
      recordActiveKey(act.displayCategory, act.item, i);
    } else {
      errors.push({
        severity: 'error',
        code: 'UNKNOWN_ACTION_TYPE',
        message: `Action #${i}: unknown action type "${String((act as { action?: unknown }).action)}".`,
        actionIndex: i,
      });
    }
  }

  let sourceActiveCount = 0;
  let untouchedActiveCount = 0;
  for (const src of sourceItems) {
    if (!src.active) continue;
    sourceActiveCount++;
    if (!seenSourceRows.has(src.rowIndex)) {
      if (plan.mode === 'restructure') {
        errors.push({
          severity: 'error',
          code: 'MISSING_ACTIVE_SOURCE_ROW',
          message: `Active source row ${src.rowIndex} ("${src.item}") is not accounted for in restructure plan.`,
          sourceRowIndex: src.rowIndex,
        });
      } else if (plan.mode === 'annual') {
        untouchedActiveCount++;
        recordActiveKey(formatCatalogDisplayCategory(src), src.item, null, src.rowIndex);
      }
    }
  }

  for (const occurrences of activeResultingKeys.values()) {
    if (occurrences.length <= 1) continue;
    const sample = occurrences[0];
    const refs = occurrences
      .map((o) =>
        o.actionIndex !== null ? `action #${o.actionIndex}` : `untouched row ${o.sourceRowIndex}`
      )
      .join(', ');
    for (const occ of occurrences) {
      if (occ.actionIndex !== null) {
        errors.push({
          severity: 'error',
          code: 'DUPLICATE_DISPLAY_ITEM',
          message: `Duplicate active (Display Category, Item) pair ("${sample.displayCategory}", "${sample.item}") across ${refs}.`,
          actionIndex: occ.actionIndex,
          sourceRowIndex: occ.sourceRowIndex,
        });
      }
    }
  }

  const resultingActiveCount =
    keptCount + mergedActionCount + addedCount + (plan.mode === 'annual' ? untouchedActiveCount : 0);
  const unapprovedFlaggedCount = flaggedEntries.filter((f) => !f.approved).length;

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    flaggedEntries,
    stats: {
      sourceTotalCount: sourceItems.length,
      sourceActiveCount,
      resultingActiveCount,
      keptCount,
      renamedOrMovedCount,
      mergedActionCount,
      mergedSourceCount,
      retiredCount,
      addedCount,
      flaggedCount: flaggedEntries.length,
      unapprovedFlaggedCount,
    },
  };
}

/**
 * Checks all pre-flight safety gates before applying a CatalogAuditPlan to Google Sheets.
 */
export function checkApplyReadiness(
  sourceItems: CatalogItem[],
  plan: CatalogAuditPlan,
  existingSheetNames: string[],
  backupTabName = 'Valuation Guide Legacy'
): { ok: boolean; blockers: string[]; validation: CatalogAuditValidationResult } {
  const validation = validateCatalogAuditPlan(sourceItems, plan);
  const blockers: string[] = [];

  const liveChecksum = computeSourceChecksum(sourceItems);
  if (liveChecksum !== plan.sourceChecksum) {
    blockers.push(
      `Source checksum mismatch: live sheet (${liveChecksum}) differs from plan (${plan.sourceChecksum}). Re-run audit before applying.`
    );
  }

  if (validation.errors.length > 0) {
    blockers.push(
      `Plan has ${validation.errors.length} validation error(s): ${validation.errors
        .slice(0, 3)
        .map((e) => e.message)
        .join(' | ')}`
    );
  }

  const unapproved = validation.flaggedEntries.filter((f) => !f.approved);
  if (unapproved.length > 0) {
    blockers.push(
      `${unapproved.length} flagged item(s) require explicit approval (approved: true): ${unapproved
        .slice(0, 5)
        .map((f) => f.label)
        .join(', ')}`
    );
  }

  if (plan.mode === 'restructure') {
    const normalizedBackup = backupTabName.trim().toLowerCase();
    const conflict = existingSheetNames.find(
      (name) => name.trim().toLowerCase() === normalizedBackup
    );
    if (conflict) {
      blockers.push(
        `Backup tab "${conflict}" already exists; aborting to avoid overwriting an existing snapshot.`
      );
    }
  }

  return {
    ok: blockers.length === 0,
    blockers,
    validation,
  };
}

/**
 * Builds sorted 14-column Valuation Guide sheet rows (header + active rows) with exact
 * row-indexed =MAX(F,H)/=MAX(G,I) formulas and safe F/G preservation.
 */
export function buildRestructuredSheetRows(
  sourceItems: CatalogItem[],
  plan: CatalogAuditPlan,
  tag: string
): unknown[][] {
  const sourceByRow = new Map<number, CatalogItem>();
  for (const src of sourceItems) {
    sourceByRow.set(src.rowIndex, src);
  }

  const seenRows = new Set<number>();
  const entries: ResultingEntry[] = [];

  for (let i = 0; i < plan.actions.length; i++) {
    const act = plan.actions[i];
    if (act.action === 'retire') {
      seenRows.add(act.sourceRowIndex);
      continue;
    }

    if (act.action === 'keep') {
      seenRows.add(act.sourceRowIndex);
      const src = sourceByRow.get(act.sourceRowIndex);
      let origHigh: number | '' = '';
      let origMedium: number | '' = '';
      if (src) {
        const auditedHigh = round2(act.highValue);
        const auditedMed = round2(act.mediumValue);
        const highOk = src.highValue === null || round2(src.highValue) <= auditedHigh;
        const medOk = src.mediumValue === null || round2(src.mediumValue) <= auditedMed;
        if (highOk && medOk) {
          origHigh = src.highValue !== null ? round2(src.highValue) : '';
          origMedium = src.mediumValue !== null ? round2(src.mediumValue) : '';
        }
      }
      entries.push({
        actionIndex: i,
        category: trimStr(act.category),
        sub1: trimStr(act.sub1),
        sub2: trimStr(act.sub2),
        displayCategory: trimStr(act.displayCategory),
        item: trimStr(act.item),
        highValue: round2(act.highValue),
        mediumValue: round2(act.mediumValue),
        origHigh,
        origMedium,
      });
    } else if (act.action === 'merge') {
      for (const idx of act.sourceRowIndices) {
        seenRows.add(idx);
      }
      entries.push({
        actionIndex: i,
        category: trimStr(act.category),
        sub1: trimStr(act.sub1),
        sub2: trimStr(act.sub2),
        displayCategory: trimStr(act.displayCategory),
        item: trimStr(act.item),
        highValue: round2(act.highValue),
        mediumValue: round2(act.mediumValue),
        origHigh: '',
        origMedium: '',
      });
    } else if (act.action === 'add') {
      entries.push({
        actionIndex: i,
        category: trimStr(act.category),
        sub1: trimStr(act.sub1),
        sub2: trimStr(act.sub2),
        displayCategory: trimStr(act.displayCategory),
        item: trimStr(act.item),
        highValue: round2(act.highValue),
        mediumValue: round2(act.mediumValue),
        origHigh: '',
        origMedium: '',
      });
    }
  }

  if (plan.mode === 'annual') {
    for (const src of sourceItems) {
      if (!src.active || seenRows.has(src.rowIndex)) continue;
      const highVal = round2(src.effectiveHigh);
      const medVal = round2(src.effectiveMedium);
      const highOk = src.highValue === null || round2(src.highValue) <= highVal;
      const medOk = src.mediumValue === null || round2(src.mediumValue) <= medVal;
      const origHigh = highOk && medOk && src.highValue !== null ? round2(src.highValue) : '';
      const origMedium = highOk && medOk && src.mediumValue !== null ? round2(src.mediumValue) : '';
      entries.push({
        actionIndex: null,
        category: src.category.trim(),
        sub1: src.sub1.trim(),
        sub2: src.sub2.trim(),
        displayCategory: formatCatalogDisplayCategory(src),
        item: src.item.trim(),
        highValue: highVal,
        mediumValue: medVal,
        origHigh,
        origMedium,
      });
    }
  }

  entries.sort(
    (a, b) =>
      compareCaseInsensitive(a.category, b.category) ||
      compareCaseInsensitive(a.sub1, b.sub1) ||
      compareCaseInsensitive(a.sub2, b.sub2) ||
      compareCaseInsensitive(a.item, b.item)
  );

  const sanitizedTag = sanitizeSheetCell(tag);
  const rows: unknown[][] = [[...SHEET_HEADERS]];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const r = i + 2; // 1-based sheet row (row 1 is header)
    const structured: RestructuredSheetRow = {
      rowNumber: r,
      category: sanitizeSheetCell(entry.category),
      sub1: sanitizeSheetCell(entry.sub1),
      sub2: sanitizeSheetCell(entry.sub2),
      sub3: '',
      item: sanitizeSheetCell(entry.item),
      highValue: entry.origHigh,
      mediumValue: entry.origMedium,
      high2025: entry.highValue,
      medium2025: entry.mediumValue,
      effectiveHighFormula: `=IF(AND(F${r}="",H${r}=""),"",MAX(F${r},H${r}))`,
      effectiveMediumFormula: `=IF(AND(G${r}="",I${r}=""),"",MAX(G${r},I${r}))`,
      active: true,
      lastUpdated: sanitizedTag,
      displayCategory: sanitizeSheetCell(entry.displayCategory),
    };
    rows.push([
      structured.category,
      structured.sub1,
      structured.sub2,
      structured.sub3,
      structured.item,
      structured.highValue,
      structured.mediumValue,
      structured.high2025,
      structured.medium2025,
      structured.effectiveHighFormula,
      structured.effectiveMediumFormula,
      structured.active,
      structured.lastUpdated,
      structured.displayCategory,
    ]);
  }

  return rows;
}

function escapeMd(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function formatMoney(val: number | undefined): string {
  return val !== undefined && Number.isFinite(val) ? `$${round2(val).toFixed(2)}` : '—';
}

function formatPathTuple(category: string, sub1: string, sub2: string): string {
  return [category, sub1, sub2].map((s) => s.trim()).filter(Boolean).join(' › ');
}

/**
 * Renders a human-reviewable Markdown report summarizing counts, flagged FMVs,
 * validation issues, and category-grouped changes.
 */
export function renderCatalogAuditReport(
  sourceItems: CatalogItem[],
  plan: CatalogAuditPlan,
  validation: CatalogAuditValidationResult
): string {
  const sourceByRow = new Map<number, CatalogItem>();
  for (const src of sourceItems) {
    sourceByRow.set(src.rowIndex, src);
  }

  const lines: string[] = [];
  const { stats } = validation;

  lines.push('# Catalog Audit Report');
  lines.push('');
  lines.push(`- **Mode:** \`${plan.mode}\``);
  lines.push(`- **Generated:** ${plan.generatedAt}`);
  lines.push(`- **Source Checksum:** \`${plan.sourceChecksum}\``);
  lines.push(`- **Validation Status:** ${validation.ok ? 'PASS' : 'FAIL'}`);
  lines.push('');

  lines.push('## Summary');
  lines.push('');
  lines.push('| Metric | Count |');
  lines.push('|---|---:|');
  lines.push(`| Source Rows (Total / Active) | ${stats.sourceTotalCount} / ${stats.sourceActiveCount} |`);
  lines.push(`| Resulting Active Rows | ${stats.resultingActiveCount} |`);
  lines.push(`| Kept (Total / Renamed or Moved) | ${stats.keptCount} / ${stats.renamedOrMovedCount} |`);
  lines.push(`| Merged (Groups / Source Rows) | ${stats.mergedActionCount} / ${stats.mergedSourceCount} |`);
  lines.push(`| Retired | ${stats.retiredCount} |`);
  lines.push(`| Added | ${stats.addedCount} |`);
  lines.push(`| Flagged FMVs (Total / Unapproved) | ${stats.flaggedCount} / ${stats.unapprovedFlaggedCount} |`);
  lines.push(`| Validation Errors / Warnings | ${validation.errors.length} / ${validation.warnings.length} |`);
  lines.push('');

  if (validation.errors.length > 0) {
    lines.push('## Validation Errors');
    lines.push('');
    for (const err of validation.errors) {
      lines.push(`- **[${err.code}]** ${err.message}`);
    }
    lines.push('');
  }

  if (validation.warnings.length > 0) {
    lines.push('## Validation Warnings');
    lines.push('');
    for (const warn of validation.warnings) {
      lines.push(`- **[${warn.code}]** ${warn.message}`);
    }
    lines.push('');
  }

  lines.push('## Flagged FMVs & Items');
  lines.push('');
  if (validation.flaggedEntries.length === 0) {
    lines.push('None.');
  } else {
    lines.push('| Approved | Action | Item | New High | Baseline High | Reasons |');
    lines.push('|---|---|---|---:|---:|---|');
    for (const flag of validation.flaggedEntries) {
      lines.push(
        `| ${flag.approved ? 'Yes' : 'No'} | ${flag.action} | ${escapeMd(flag.label)} | ${formatMoney(flag.highValue)} | ${formatMoney(flag.baselineHigh)} | ${escapeMd(flag.reasons.join('; '))} |`
      );
    }
  }
  lines.push('');

  interface CategoryGroup {
    unchangedCount: number;
    renames: Array<{ src?: CatalogItem; act: Extract<CatalogAuditAction, { action: 'keep' }> }>;
    merges: Array<{ sources: CatalogItem[]; act: Extract<CatalogAuditAction, { action: 'merge' }> }>;
    additions: Array<Extract<CatalogAuditAction, { action: 'add' }>>;
    retirements: Array<{ src?: CatalogItem; act: Extract<CatalogAuditAction, { action: 'retire' }> }>;
  }

  const byCategory = new Map<string, CategoryGroup>();
  const getGroup = (cat: string): CategoryGroup => {
    const key = cat.trim() || '(Uncategorized)';
    let g = byCategory.get(key);
    if (!g) {
      g = { unchangedCount: 0, renames: [], merges: [], additions: [], retirements: [] };
      byCategory.set(key, g);
    }
    return g;
  };

  for (const act of plan.actions) {
    if (act.action === 'keep') {
      const group = getGroup(act.category);
      const src = sourceByRow.get(act.sourceRowIndex);
      if (src && !isKeepModified(src, act)) {
        group.unchangedCount++;
      } else {
        group.renames.push({ src, act });
      }
    } else if (act.action === 'merge') {
      const group = getGroup(act.category);
      const sources = act.sourceRowIndices
        .map((id) => sourceByRow.get(id))
        .filter((s): s is CatalogItem => Boolean(s));
      group.merges.push({ sources, act });
    } else if (act.action === 'add') {
      getGroup(act.category).additions.push(act);
    } else if (act.action === 'retire') {
      const src = sourceByRow.get(act.sourceRowIndex);
      getGroup(src?.category ?? '(Unknown)').retirements.push({ src, act });
    }
  }

  lines.push('## Changes by Category');
  lines.push('');

  const sortedCategories = [...byCategory.keys()].sort(compareCaseInsensitive);
  if (sortedCategories.length === 0) {
    lines.push('No actions in plan.');
    lines.push('');
  }

  for (const cat of sortedCategories) {
    const group = byCategory.get(cat)!;
    lines.push(`### ${cat}`);
    lines.push('');
    lines.push(
      `Unchanged keeps: ${group.unchangedCount} | Renames/Moves: ${group.renames.length} | Merges: ${group.merges.length} | Additions: ${group.additions.length} | Retirements: ${group.retirements.length}`
    );
    lines.push('');

    if (group.renames.length > 0) {
      lines.push('#### Renames & Moves');
      lines.push('');
      lines.push('| Row | Old Path › Item | New Path › Item | Display Category | High / Med |');
      lines.push('|---:|---|---|---|---|');
      for (const { src, act } of group.renames) {
        const oldLabel = src
          ? `${formatPathTuple(src.category, src.sub1, src.sub2)} › ${src.item}`
          : `Row ${act.sourceRowIndex}`;
        const newLabel = `${formatPathTuple(act.category, act.sub1, act.sub2)} › ${act.item}`;
        lines.push(
          `| ${act.sourceRowIndex} | ${escapeMd(oldLabel)} | ${escapeMd(newLabel)} | ${escapeMd(act.displayCategory)} | ${formatMoney(act.highValue)} / ${formatMoney(act.mediumValue)} |`
        );
      }
      lines.push('');
    }

    if (group.merges.length > 0) {
      lines.push('#### Merges');
      lines.push('');
      lines.push('| Source Rows | Merged Sources | Canonical Item | Display Category | High / Med | Rationale |');
      lines.push('|---|---|---|---|---|---|');
      for (const { sources, act } of group.merges) {
        const srcLabels =
          sources.length > 0
            ? sources.map((s) => `${s.item} (#${s.rowIndex})`).join(', ')
            : act.sourceRowIndices.join(', ');
        lines.push(
          `| ${act.sourceRowIndices.join(', ')} | ${escapeMd(srcLabels)} | ${escapeMd(act.item)} | ${escapeMd(act.displayCategory)} | ${formatMoney(act.highValue)} / ${formatMoney(act.mediumValue)} | ${escapeMd(act.rationale)} |`
        );
      }
      lines.push('');
    }

    if (group.additions.length > 0) {
      lines.push('#### Additions');
      lines.push('');
      lines.push('| Path | Item | Display Category | High / Med | Rationale |');
      lines.push('|---|---|---|---|---|');
      for (const act of group.additions) {
        lines.push(
          `| ${escapeMd(formatPathTuple(act.category, act.sub1, act.sub2))} | ${escapeMd(act.item)} | ${escapeMd(act.displayCategory)} | ${formatMoney(act.highValue)} / ${formatMoney(act.mediumValue)} | ${escapeMd(act.rationale)} |`
        );
      }
      lines.push('');
    }

    if (group.retirements.length > 0) {
      lines.push('#### Retirements');
      lines.push('');
      lines.push('| Row | Item | Old Path | Reason |');
      lines.push('|---:|---|---|---|');
      for (const { src, act } of group.retirements) {
        const itemLabel = src ? src.item : `(row ${act.sourceRowIndex})`;
        const oldPath = src ? formatPathTuple(src.category, src.sub1, src.sub2) : '—';
        lines.push(
          `| ${act.sourceRowIndex} | ${escapeMd(itemLabel)} | ${escapeMd(oldPath)} | ${escapeMd(act.reason)} |`
        );
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}
