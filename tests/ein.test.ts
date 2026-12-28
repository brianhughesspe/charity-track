import { describe, it, expect } from 'vitest';
import { formatEin } from '../src/shared/ein';

describe('formatEin', () => {
  it('left-pads 8-digit integer EINs from ProPublica with leading zero', () => {
    expect(formatEin(41234567)).toBe('04-1234567');
    expect(formatEin('41234567')).toBe('04-1234567');
  });

  it('left-pads shorter 1-7 digit numeric strings', () => {
    expect(formatEin(123456)).toBe('00-0123456');
    expect(formatEin('1')).toBe('00-0000001');
  });

  it('passes through already formatted 9-digit EINs', () => {
    expect(formatEin('92-0635616')).toBe('92-0635616');
    expect(formatEin('04-1234567')).toBe('04-1234567');
  });

  it('strips non-digits and formats 9-digit unformatted EINs', () => {
    expect(formatEin('920635616')).toBe('92-0635616');
    expect(formatEin(' 92 0635616 ')).toBe('92-0635616');
  });

  it('returns empty string for undefined, empty, 0-digit, or >9-digit inputs', () => {
    expect(formatEin(undefined)).toBe('');
    expect(formatEin('')).toBe('');
    expect(formatEin('   ')).toBe('');
    expect(formatEin('abc-def')).toBe('');
    expect(formatEin('1234567890')).toBe('');
    expect(formatEin(1234567890)).toBe('');
  });
});
