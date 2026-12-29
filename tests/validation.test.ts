import { describe, it, expect } from 'vitest';
import {
  sanitizeSheetCell,
  round2,
  validateDonationInput,
  validateCharityInput,
} from '../src/shared/validation';
import type { DonationInput } from '../src/shared/types';

describe('sanitizeSheetCell', () => {
  it('trims whitespace and passes normal strings through unchanged', () => {
    expect(sanitizeSheetCell('  Winter Coat  ')).toBe('Winter Coat');
    expect(sanitizeSheetCell('Receipt #123')).toBe('Receipt #123');
  });

  it('prefixes formula injection characters with single quote', () => {
    expect(sanitizeSheetCell('=SUM(A1:A10)')).toBe("'=SUM(A1:A10)");
    expect(sanitizeSheetCell('  +cmd|" /C calc"!A0')).toBe("'+cmd|\" /C calc\"!A0");
    expect(sanitizeSheetCell('-1+1')).toBe("'-1+1");
    expect(sanitizeSheetCell('@SUM(1,2)')).toBe("'@SUM(1,2)");
    expect(sanitizeSheetCell('\t=1+1')).toBe("'=1+1");
    expect(sanitizeSheetCell('\r+1+1')).toBe("'+1+1");
  });
});

describe('round2', () => {
  it('rounds floating point values accurately to 2 decimal places', () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2(3 * 4.333)).toBe(13);
    expect(round2(19.994)).toBe(19.99);
    expect(round2(19.995)).toBe(20);
  });
});

describe('validateDonationInput', () => {
  const validGoods: DonationInput = {
    charityId: 'ch_1',
    donationDate: '2026-03-15',
    type: 'goods',
    itemName: 'Winter Coat',
    category: 'Clothing',
    quality: 'High',
    quantity: 3,
    unitFmv: 25.5,
    notes: 'Good condition',
  };

  const validCash: DonationInput = {
    charityId: 'ch_1',
    donationDate: '2026-12-01',
    type: 'cash',
    amount: 250,
    paymentType: 'Card',
    receiptRef: 'REC-001',
  };

  it('accepts valid goods donation and computes taxYear and totalValue', () => {
    const res = validateDonationInput(validGoods);
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.taxYear).toBe(2026);
      expect(res.totalValue).toBe(76.5);
      expect(res.sanitized.quantity).toBe(3);
      expect(res.sanitized.unitFmv).toBe(25.5);
    }
  });

  it('accepts valid cash donation and computes taxYear and totalValue', () => {
    const res = validateDonationInput(validCash);
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.taxYear).toBe(2026);
      expect(res.totalValue).toBe(250);
    }
  });

  it('sanitizes string fields against formula injection', () => {
    const res = validateDonationInput({
      ...validGoods,
      itemName: '=HYPERLINK("http://evil")',
      category: '+Clothing',
      receiptRef: '@ref',
      notes: '-note',
    });
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.sanitized.itemName).toBe('\'=HYPERLINK("http://evil")');
      expect(res.sanitized.category).toBe("'+Clothing");
      expect(res.sanitized.receiptRef).toBe("'@ref");
      expect(res.sanitized.notes).toBe("'-note");
    }
  });

  it('rejects empty or missing charityId', () => {
    const res = validateDonationInput({ ...validCash, charityId: '   ' });
    expect(res.valid).toBe(false);
  });

  it('rejects malformed dates, impossible calendar dates, and out-of-range years', () => {
    expect(validateDonationInput({ ...validCash, donationDate: '03/15/2026' }).valid).toBe(false);
    expect(validateDonationInput({ ...validCash, donationDate: '2026-02-31' }).valid).toBe(false);
    expect(validateDonationInput({ ...validCash, donationDate: '2025-02-29' }).valid).toBe(false);
    expect(validateDonationInput({ ...validCash, donationDate: '1989-12-31' }).valid).toBe(false);
    expect(validateDonationInput({ ...validCash, donationDate: '2101-01-01' }).valid).toBe(false);
    expect(validateDonationInput({ ...validCash, donationDate: '2024-02-29' }).valid).toBe(true);
  });

  it('rejects cleared, empty, zero, negative, float, NaN, or >10000 goods quantity (never silently defaults)', () => {
    for (const badQty of [undefined, null, '', '   ', 0, -1, 1.5, NaN, 10001]) {
      const res = validateDonationInput({ ...validGoods, quantity: badQty as never });
      expect(res.valid).toBe(false);
    }
    expect(validateDonationInput({ ...validGoods, quantity: 1 }).valid).toBe(true);
    expect(validateDonationInput({ ...validGoods, quantity: 10000 }).valid).toBe(true);
  });

  it('rejects cleared, empty, <=0, NaN, or >100000 goods unitFmv', () => {
    for (const badFmv of [undefined, null, '', 0, -5, 0.009, NaN, 100000.01]) {
      const res = validateDonationInput({ ...validGoods, unitFmv: badFmv as never });
      expect(res.valid).toBe(false);
    }
    expect(validateDonationInput({ ...validGoods, unitFmv: 0.01 }).valid).toBe(true);
    expect(validateDonationInput({ ...validGoods, unitFmv: 100000 }).valid).toBe(true);
  });

  it('rejects invalid goods itemName and quality', () => {
    expect(validateDonationInput({ ...validGoods, itemName: '  ' }).valid).toBe(false);
    expect(validateDonationInput({ ...validGoods, quality: 'Low' as never }).valid).toBe(false);
  });

  it('rejects cleared, empty, <=0, NaN, or >10000000 cash amount and invalid paymentType', () => {
    for (const badAmt of [undefined, null, '', 0, -10, 0.005, NaN, 10000000.01]) {
      const res = validateDonationInput({ ...validCash, amount: badAmt as never });
      expect(res.valid).toBe(false);
    }
    expect(validateDonationInput({ ...validCash, amount: 0.01 }).valid).toBe(true);
    expect(validateDonationInput({ ...validCash, amount: 10000000 }).valid).toBe(true);
    expect(validateDonationInput({ ...validCash, paymentType: 'Crypto' as never }).valid).toBe(false);
  });

  it('rounds totalValue to 2 decimal places', () => {
    const res = validateDonationInput({
      ...validGoods,
      quantity: 3,
      unitFmv: 1.006,
    });
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.totalValue).toBe(3.02);
    }
  });

  it('sanitizes formula prefixes on every line of multi-receipt receiptRef and rejects > 10 receipts', () => {
    const multi = validateDonationInput({
      ...validGoods,
      receiptRef: 'drive:abc|p1.jpg\n=HYPERLINK("http://evil")\n+second.pdf\ndrive:abc|p1.jpg',
    });
    expect(multi.valid).toBe(true);
    if (multi.valid) {
      expect(multi.sanitized.receiptRef).toBe(
        'drive:abc|p1.jpg\n\'=HYPERLINK("http://evil")\n\'+second.pdf'
      );
    }

    const eleven = Array.from({ length: 11 }, (_, i) => `r${i + 1}.pdf`).join('\n');
    const tooMany = validateDonationInput({ ...validGoods, receiptRef: eleven });
    expect(tooMany.valid).toBe(false);
  });

  it('accepts valid batchId and rejects malformed or >64-char batchId', () => {
    const ok = validateDonationInput({ ...validGoods, batchId: '  batch_2026-abc123  ' });
    expect(ok.valid).toBe(true);
    if (ok.valid) {
      expect(ok.sanitized.batchId).toBe('batch_2026-abc123');
    }

    expect(validateDonationInput({ ...validGoods, batchId: '' }).valid).toBe(true);
    expect(validateDonationInput({ ...validGoods, batchId: 'bad id with spaces' }).valid).toBe(false);
    expect(validateDonationInput({ ...validGoods, batchId: '-leading-dash' }).valid).toBe(false);
    expect(validateDonationInput({ ...validGoods, batchId: 'a'.repeat(65) }).valid).toBe(false);
    expect(validateDonationInput({ ...validGoods, batchId: 123 as never }).valid).toBe(false);

    const nullBatch = validateDonationInput({ ...validGoods, batchId: null as never });
    expect(nullBatch.valid).toBe(true);
    if (nullBatch.valid) {
      expect(nullBatch.sanitized.batchId).toBeUndefined();
    }
  });

  it('splits bare CR (\\r) line endings in multi-receipt receiptRef and sanitizes every line', () => {
    const res = validateDonationInput({
      ...validGoods,
      receiptRef: 'drive:id1|a.jpg\r=HYPERLINK("http://evil")\rdrive:id2|b.jpg',
    });
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.sanitized.receiptRef).toBe(
        'drive:id1|a.jpg\n\'=HYPERLINK("http://evil")\ndrive:id2|b.jpg'
      );
    }
  });
});

describe('validateCharityInput', () => {
  it('validates and sanitizes charity name, address, and optional 9-digit EIN', () => {
    const res = validateCharityInput({
      name: '=Goodwill',
      address: ' +123 Main St ',
      ein: '920635616',
    });
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.sanitized.name).toBe("'=Goodwill");
      expect(res.sanitized.address).toBe("'+123 Main St");
      expect(res.sanitized.ein).toBe('92-0635616');
    }
  });

  it('allows omitted or blank EIN', () => {
    expect(validateCharityInput({ name: 'Red Cross' }).valid).toBe(true);
    const res = validateCharityInput({ name: 'Red Cross', ein: '   ' });
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.sanitized.ein).toBe('');
    }
  });

  it('rejects empty name or non-empty EIN without 9 digits', () => {
    expect(validateCharityInput({ name: '  ' }).valid).toBe(false);
    expect(validateCharityInput({ name: 'Goodwill', ein: '12345' }).valid).toBe(false);
    expect(validateCharityInput({ name: 'Goodwill', ein: 'abc' }).valid).toBe(false);
    expect(validateCharityInput({ name: 'Goodwill', ein: '1234567890' }).valid).toBe(false);
  });
});
