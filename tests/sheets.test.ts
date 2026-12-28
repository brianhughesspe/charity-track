import { describe, it, expect } from 'vitest';
import {
  ensureSchema,
  readTableRows,
  TAB_NAMES,
  TABLE_HEADERS,
  type SheetLike,
  type SpreadsheetLike,
} from '../src/server/sheets';

export class FakeSheet implements SheetLike {
  rows: unknown[][] = [];
  constructor(private readonly name: string, initialRows: unknown[][] = []) {
    this.rows = initialRows.map((r) => [...r]);
  }
  getName() {
    return this.name;
  }
  getLastRow() {
    return this.rows.length;
  }
  getLastColumn() {
    return this.rows.reduce((max, r) => Math.max(max, r.length), 0);
  }
  getRange(row: number, col: number, numRows = 1, numCols = 1) {
    return {
      getValues: () => {
        const out: unknown[][] = [];
        for (let r = 0; r < numRows; r++) {
          const src = this.rows[row - 1 + r] || [];
          const line: unknown[] = [];
          for (let c = 0; c < numCols; c++) {
            line.push(src[col - 1 + c] ?? '');
          }
          out.push(line);
        }
        return out;
      },
      setValues: (vals: unknown[][]) => {
        for (let r = 0; r < vals.length; r++) {
          const idx = row - 1 + r;
          while (this.rows.length <= idx) this.rows.push([]);
          for (let c = 0; c < vals[r].length; c++) {
            this.rows[idx][col - 1 + c] = vals[r][c];
          }
        }
      },
    };
  }
  appendRow(row: unknown[]) {
    this.rows.push([...row]);
  }
  deleteRow(rowPosition: number) {
    this.rows.splice(rowPosition - 1, 1);
  }
}

export class FakeSpreadsheet implements SpreadsheetLike {
  sheets = new Map<string, FakeSheet>();
  getSheetByName(name: string) {
    return this.sheets.get(name) ?? null;
  }
  insertSheet(name: string) {
    const s = new FakeSheet(name);
    this.sheets.set(name, s);
    return s;
  }
}

describe('ensureSchema', () => {
  it('initializes missing tabs with headers and seeds admin user', () => {
    const ss = new FakeSpreadsheet();
    ensureSchema(ss, 'brian.hughesspe@gmail.com', '2026-12-28T00:00:00Z');

    for (const [tabName, headers] of Object.entries(TABLE_HEADERS)) {
      const sheet = ss.getSheetByName(tabName);
      expect(sheet).not.toBeNull();
      expect(sheet!.getRange(1, 1, 1, headers.length).getValues()[0]).toEqual(headers);
    }

    const users = readTableRows(ss.getSheetByName(TAB_NAMES.USERS)!);
    expect(users).toHaveLength(1);
    expect(users[0][1]).toBe('brian.hughesspe@gmail.com');
    expect(users[0][3]).toBe('admin');
    expect(users[0][4]).toBe('active');
  });

  it('is idempotent on second run and does not duplicate admin', () => {
    const ss = new FakeSpreadsheet();
    ensureSchema(ss, 'brian.hughesspe@gmail.com', '2026-12-28T00:00:00Z');
    ensureSchema(ss, 'brian.hughesspe@gmail.com', '2026-12-29T00:00:00Z');

    const users = readTableRows(ss.getSheetByName(TAB_NAMES.USERS)!);
    expect(users).toHaveLength(1);
  });
});
