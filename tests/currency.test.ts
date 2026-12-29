import { describe, it, expect } from 'vitest';
import {
  formatCurrencyDraftOnBlur,
  formatCurrencyValue,
  parseCurrencyDraft,
  sanitizeCurrencyDraft,
} from '../src/client/currency';

describe('currency input helpers', () => {
  it('sanitizeCurrencyDraft allows digits and one decimal with at most 2 fractional digits', () => {
    expect(sanitizeCurrencyDraft('$12.50')).toBe('12.50');
    expect(sanitizeCurrencyDraft('12.567')).toBe('12.56');
    expect(sanitizeCurrencyDraft('12..3.4')).toBe('12.34');
    expect(sanitizeCurrencyDraft('abc.75xyz')).toBe('.75');
    expect(sanitizeCurrencyDraft('')).toBe('');
  });

  it('formatCurrencyDraftOnBlur formats valid amounts to 2 decimals and keeps empty empty', () => {
    expect(formatCurrencyDraftOnBlur('12')).toBe('12.00');
    expect(formatCurrencyDraftOnBlur('12.5')).toBe('12.50');
    expect(formatCurrencyDraftOnBlur('.75')).toBe('0.75');
    expect(formatCurrencyDraftOnBlur('0')).toBe('0.00');
    expect(formatCurrencyDraftOnBlur('   ')).toBe('');
    expect(formatCurrencyDraftOnBlur('.')).toBe('');
  });

  it('formatCurrencyValue and parseCurrencyDraft round-trip cleanly', () => {
    expect(formatCurrencyValue(25)).toBe('25.00');
    expect(formatCurrencyValue(12.5)).toBe('12.50');
    expect(formatCurrencyValue(null)).toBe('');
    expect(parseCurrencyDraft('14.50')).toBe(14.5);
    expect(parseCurrencyDraft('')).toBeNull();
    expect(parseCurrencyDraft('.')).toBeNull();
    expect(parseCurrencyDraft('12.')).toBe(12);
    expect(parseCurrencyDraft('-5')).toBeNull();
    expect(parseCurrencyDraft('9'.repeat(400))).toBeNull();
    expect(formatCurrencyValue(-5)).toBe('');
    expect(formatCurrencyValue(Number.NaN)).toBe('');
    expect(formatCurrencyValue(Number.POSITIVE_INFINITY)).toBe('');
    expect(formatCurrencyValue(1e15)).toBe('');
  });
});
