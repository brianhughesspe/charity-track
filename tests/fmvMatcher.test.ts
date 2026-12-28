import { describe, it, expect } from 'vitest';
import { matchFmvGuides } from '../src/shared/fmvMatcher';

const VALUATION_HEADER = [
  'Category',
  'Subcategory 1',
  'Subcategory 2',
  'Subcategory 3',
  'Item',
  'High Value',
  'Medium Value',
  '2025 High',
  '2025 Medium',
];

const GUIDE_2025_HEADER = [
  'Item Category',
  'Item Description',
  '',
  '',
  '',
  'High Quality Value',
  'Medium Quality Value',
];

describe('matchFmvGuides', () => {
  it('matches exact normalized category and item name (including punctuation/plural noise)', () => {
    const valuationRows = [
      VALUATION_HEADER,
      ['Automotive Supplies', 'Accessories', 'Accessories', 'Accessories', 'Bra', '$14.00', '$10.00'],
      ['Clothing', 'Women', 'Tops', 'Tops', "Women's Shirt", '$12.00', '$8.00'],
    ];
    const guide2025Rows = [
      GUIDE_2025_HEADER,
      ['Automotive Supplies', 'Automotive', 'Bra', '', '', '$11.79', '$8.25'],
      ['Clothing', 'Women', 'Shirts', '', '', '$15.00', '$10.50'],
    ];

    const result = matchFmvGuides(valuationRows, guide2025Rows);

    expect(result.matched).toHaveLength(2);
    expect(result.matched[0]).toMatchObject({
      rowIndex: 2,
      high2025: 11.79,
      medium2025: 8.25,
      confidence: 'exact',
    });
    expect(result.matched[1]).toMatchObject({
      rowIndex: 3,
      high2025: 15,
      medium2025: 10.5,
      confidence: 'exact',
    });
    expect(result.unmatchedValuation).toEqual([]);
    expect(result.netNew2025).toEqual([]);
  });

  it('matches via token-set similarity within the same category for Car Audio / Receivers and CD Changers', () => {
    const valuationRows = [
      VALUATION_HEADER,
      ['Automotive Supplies', 'Car Audio', 'Receivers', 'Receivers', 'AM/FM Receiver', '$24.00', '$17.00'],
      ['Automotive Supplies', 'Car Audio', 'Receivers', 'Receivers', 'Cassette Receiver', '$29.00', '$20.00'],
      ['Automotive Supplies', 'Car Audio', 'CD Changers', 'CD Changers', '10 Disc', '$45.00', '$31.00'],
      ['Automotive Supplies', 'Car Audio', 'CD Changers', 'CD Changers', '12 Disc', '$46.00', '$32.00'],
    ];
    const guide2025Rows = [
      GUIDE_2025_HEADER,
      ['Automotive Supplies', 'Automotive', 'Receiver', 'AM/FM', '', '$30.03', '$21.02'],
      ['Automotive Supplies', 'Automotive', 'Receiver', 'Cassette', '', '$17.15', '$12.01'],
      ['Automotive Supplies', 'Automotive', 'CD Changer', '10 Disc', '', '$29.50', '$20.65'],
      ['Automotive Supplies', 'Automotive', 'CD Changers', '12 Disc', '', '$29.50', '$20.65'],
    ];

    const result = matchFmvGuides(valuationRows, guide2025Rows);

    expect(result.matched).toHaveLength(4);
    expect(result.matched.find((m) => m.rowIndex === 2)).toMatchObject({
      high2025: 30.03,
      medium2025: 21.02,
      confidence: 'token',
    });
    expect(result.matched.find((m) => m.rowIndex === 3)).toMatchObject({
      high2025: 17.15,
      medium2025: 12.01,
      confidence: 'token',
    });
    expect(result.matched.find((m) => m.rowIndex === 4)).toMatchObject({
      high2025: 29.5,
      medium2025: 20.65,
      confidence: 'token',
    });
    expect(result.matched.find((m) => m.rowIndex === 5)).toMatchObject({
      high2025: 29.5,
      medium2025: 20.65,
      confidence: 'token',
    });
    expect(result.unmatchedValuation).toEqual([]);
    expect(result.netNew2025).toEqual([]);
  });

  it('holds unmatched valuation rows without false merge and collects netNew2025 items', () => {
    const valuationRows = [
      VALUATION_HEADER,
      ['Electronics', 'Audio', 'Audio', 'Audio', 'Reel-to-Reel Tape Deck', '$120.00', '$80.00'],
      ['Automotive Supplies', 'Accessories', 'Accessories', 'Accessories', 'Bra', '$14.00', '$10.00'],
    ];
    const guide2025Rows = [
      GUIDE_2025_HEADER,
      ['Automotive Supplies', 'Automotive', 'Bra', '', '', '$11.79', '$8.25'],
      ['Automotive Supplies', 'Automotive', 'DVD Player', '', '', '$49.26', '$34.48'],
      ['Electronics', 'Streaming', 'Apple TV 4K', '', '', '$55.00', '$38.50'],
    ];

    const result = matchFmvGuides(valuationRows, guide2025Rows);

    expect(result.matched).toHaveLength(1);
    expect(result.matched[0].rowIndex).toBe(3);
    expect(result.unmatchedValuation).toEqual([2]);
    expect(result.netNew2025).toEqual([
      {
        category: 'Automotive Supplies',
        sub1: 'Automotive',
        sub2: '',
        sub3: '',
        item: 'DVD Player',
        high2025: 49.26,
        medium2025: 34.48,
      },
      {
        category: 'Electronics',
        sub1: 'Streaming',
        sub2: '',
        sub3: '',
        item: 'Apple TV 4K',
        high2025: 55,
        medium2025: 38.5,
      },
    ]);
  });

  it('does not cross-match items across different categories or ambiguous ties', () => {
    const valuationRows = [
      VALUATION_HEADER,
      ['Furniture', 'Living Room', 'Living Room', 'Living Room', 'Amplifier', '$50.00', '$35.00'],
      ['Sports', 'Gear', 'Gear', 'Gear', 'Helmet', '$20.00', '$14.00'],
    ];
    const guide2025Rows = [
      GUIDE_2025_HEADER,
      ['Automotive Supplies', 'Automotive', 'Amplifier', '', '', '$81.71', '$57.20'],
      ['Sports', 'Gear', 'Bike Helmet Blue', '', '', '$22.00', '$15.00'],
      ['Sports', 'Gear', 'Bike Helmet Red', '', '', '$24.00', '$16.00'],
    ];

    const result = matchFmvGuides(valuationRows, guide2025Rows);

    expect(result.matched).toEqual([]);
    expect(result.unmatchedValuation).toEqual([2, 3]);
    expect(result.netNew2025).toHaveLength(3);
  });

  it('verifies upward-only MAX math compatibility with matched 2025 values', () => {
    const valuationRows = [
      VALUATION_HEADER,
      ['Automotive Supplies', 'Accessories', 'Accessories', 'Accessories', 'Cup Holder', '$2.00', '$1.50'],
      ['Automotive Supplies', 'Accessories', 'Accessories', 'Accessories', 'Bra', '$14.00', '$10.00'],
    ];
    const guide2025Rows = [
      GUIDE_2025_HEADER,
      ['Automotive Supplies', 'Automotive', 'Cup Holder', '', '', '$4.60', '$3.22'],
      ['Automotive Supplies', 'Automotive', 'Bra', '', '', '$11.79', '$8.25'],
    ];

    const result = matchFmvGuides(valuationRows, guide2025Rows);
    const cup = result.matched.find((m) => m.rowIndex === 2)!;
    const bra = result.matched.find((m) => m.rowIndex === 3)!;

    expect(Math.max(2, cup.high2025)).toBe(4.6);
    expect(Math.max(14, bra.high2025)).toBe(14);
  });
});
