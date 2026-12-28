import { describe, it, expect } from 'vitest';
import { parseLegacyYearSheet } from '../src/shared/legacyParser';

describe('legacyParser', () => {
  it('parses standard 2022 side-by-side layout with embedded EIN, lowercase quality, and 12/17/2022 discrepancy', () => {
    const rows: unknown[][] = [
      ['Item Donations', '', '', '', '', '', '', 'Cash Donations', '', '', ''],
      ['3 Friends And Some Vans Inc. (92-0635616)', '', '', '', '', '', '', 'Local Food Bank - 100 Peachtree St, Atlanta, GA 30303', '', '', ''],
      ['Donation Date', 'Donated Items', 'Quality', '# Items', 'Fair Market /Value', 'Value', '', 'Donation Date', 'PaymentType', 'Receipt', 'Amount'],
      ['12/17/2022', 'Bath Mat', 'high', 1, '$8.00', '$56.00', '', '11/5/2022', 'Card', 'REC-101', '$1,500.00'],
      ['12/17/2022', 'Winter Coat', 'medium', 2, '$25.00', '$50.00', '', '12/1/2022', 'Check', '#4421', '$250.00'],
      ['12/18/2022', 'Handmade Quilt', 'vintage', 1, '$120.00', '$120.00', '', '', '', 'Charity Total:', '$1,750.00'],
      ['', '', '', '', 'Charity Total:', '$226.00', '', '', '', 'Grand Total:', '$1,750.00'],
    ];

    const result = parseLegacyYearSheet('2022', rows);

    expect(result.charities).toHaveLength(2);
    expect(result.charities[0]).toMatchObject({
      name: '3 Friends And Some Vans Inc.',
      ein: '92-0635616',
      address: '',
    });
    expect(result.charities[1]).toMatchObject({
      name: 'Local Food Bank',
      address: '100 Peachtree St, Atlanta, GA 30303',
      ein: '',
    });

    const goods = result.donations.filter((d) => d.type === 'goods');
    const cash = result.donations.filter((d) => d.type === 'cash');

    expect(goods).toHaveLength(3);
    expect(goods[0]).toMatchObject({
      charityKey: result.charities[0].key,
      donationDate: '2022-12-17',
      type: 'goods',
      itemName: 'Bath Mat',
      quality: 'High',
      quantity: 1,
      unitFmv: 8,
      totalValue: 56, // preserves sheet Value
      sourceKey: 'legacy:2022:goods:4',
    });
    expect(goods[1].quality).toBe('Medium');
    expect(goods[2].quality).toBe('Custom');

    expect(cash).toHaveLength(2);
    expect(cash[0]).toMatchObject({
      charityKey: result.charities[1].key,
      donationDate: '2022-11-05',
      type: 'cash',
      paymentType: 'Card',
      receiptRef: 'REC-101',
      totalValue: 1500,
      sourceKey: 'legacy:2022:cash:4',
    });
    expect(cash[1]).toMatchObject({
      donationDate: '2022-12-01',
      paymentType: 'Check',
      receiptRef: '#4421',
      totalValue: 250,
      sourceKey: 'legacy:2022:cash:5',
    });

    expect(result.discrepancies).toHaveLength(1);
    expect(result.discrepancies[0]).toContain('Bath Mat');
    expect(result.discrepancies[0]).toContain('56');

    expect(result.reportedTotals).toEqual({ goods: 226, cash: 1750 });
    expect(result.parsedTotals).toEqual({ goods: 226, cash: 1750 });
  });

  it('handles 2023 blank date inheritance and 5-column shifted Goodwill rows without colliding with cash column H', () => {
    const rows: unknown[][] = [
      ['Item Donations', '', '', '', '', '', '', 'Cash Donations', '', '', ''],
      ['Goodwill of North Georgia - 2201 Lawrenceville Hwy, Decatur, GA 30033', '', '', '', '', '', '', '', '', '', ''],
      ['Donation Date', 'Donated Items', '', '', '', '', 'Quality', '# Items', 'Fair Market /Value', 'Value', ''],
      ['3/15/2023', 'Men\'s Dress Shirts', '', '', '', '', 'High', 4, '$12.00', '$48.00', ''],
      ['', 'Books', 'Hardcover', 'Fiction', '', '', 'medium', 5, '$3.00', '$15.00', ''],
      ['', '', '', '', '', '', '', '', 'Charity Total:', '$63.00', ''],
      ['Salvation Army - 1000 Main St', '', '', '', '', '', '', 'Red Cross - 500 Elm St', '', '', ''],
      ['Donation Date', 'Donated Items', 'Quality', '# Items', 'Fair Market /Value', 'Value', '', 'Donation Date', 'PaymentType', 'Receipt', 'Amount'],
      ['6/1/2023', 'Coffee Table', 'High', 1, '$40.00', '$40.00', '', '6/2/2023', 'DAF', 'DAF-99', '$500.00'],
      ['', 'Dining Chair', 'Medium', 2, '$15.00', '$30.00', '', '', '', 'Charity Total:', '$500.00'],
      ['', '', '', '', 'Charity Total:', '$70.00', '', '', '', 'Grand Total:', '$500.00'],
    ];

    const result = parseLegacyYearSheet('2023', rows);

    const goods = result.donations.filter((d) => d.type === 'goods');
    const cash = result.donations.filter((d) => d.type === 'cash');

    expect(goods).toHaveLength(4);
    expect(goods[0]).toMatchObject({
      donationDate: '2023-03-15',
      itemName: "Men's Dress Shirts",
      quality: 'High',
      quantity: 4,
      unitFmv: 12,
      totalValue: 48,
      sourceKey: 'legacy:2023:goods:4',
    });
    expect(goods[1]).toMatchObject({
      donationDate: '2023-03-15', // inherited from row 4
      itemName: 'Books Hardcover Fiction',
      quality: 'Medium',
      quantity: 5,
      unitFmv: 3,
      totalValue: 15,
      sourceKey: 'legacy:2023:goods:5',
    });
    expect(goods[2]).toMatchObject({
      donationDate: '2023-06-01',
      itemName: 'Coffee Table',
      totalValue: 40,
    });
    expect(goods[3]).toMatchObject({
      donationDate: '2023-06-01', // inherited within Salvation Army block
      itemName: 'Dining Chair',
      totalValue: 30,
    });

    // Shifted Goodwill rows (cols G:J) must NOT produce bogus cash donations
    expect(cash).toHaveLength(1);
    expect(cash[0]).toMatchObject({
      donationDate: '2023-06-02',
      paymentType: 'DAF',
      receiptRef: 'DAF-99',
      totalValue: 500,
    });

    expect(result.reportedTotals).toEqual({ goods: 133, cash: 500 });
    expect(result.parsedTotals).toEqual({ goods: 133, cash: 500 });
  });

  it('normalizes 2026 multi-line charity header, Excel serial dates, and dynamic cash header column', () => {
    const rows: unknown[][] = [
      ['Item Donations', '', '', '', '', '', '', '', '', 'Cash Donations', '', '', ''],
      [
        'American Online Giving Foundation, Inc ("AOGF") - 40 East Main Street Suite 887\nNewark, DE 19711',
        '', '', '', '', '', '', '', '',
        'American Online Giving Foundation, Inc ("AOGF") - 40 East Main Street Suite 887\nNewark, DE 19711',
        '', '', '',
      ],
      ['Donation Date', 'Donated Items', 'Quality', '# Items', 'Fair Market /Value', 'Value', '', '', '', 'Donation Date', 'PaymentType', 'Receipt', 'Amount'],
      [46023, 'Monitor', 'High', 1, 150, 150, '', '', '', 46023, 'Payroll', 'AOGF-1', '$300.00'],
      ['', '', '', '', 'Charity Total:', 150, '', '', '', '', '', 'Charity Total:', '$300.00'],
    ];

    const first = parseLegacyYearSheet('2026', rows);
    const second = parseLegacyYearSheet('2026', rows);

    // Same charity on left and right deduplicated into 1 charity record
    expect(first.charities).toHaveLength(1);
    expect(first.charities[0]).toMatchObject({
      name: 'American Online Giving Foundation, Inc ("AOGF")',
      address: '40 East Main Street Suite 887, Newark, DE 19711',
      ein: '',
    });

    // Excel serial 46023 === 2026-01-01
    expect(first.donations).toHaveLength(2);
    expect(first.donations[0].donationDate).toBe('2026-01-01');
    expect(first.donations[1]).toMatchObject({
      type: 'cash',
      donationDate: '2026-01-01',
      paymentType: 'Payroll',
      receiptRef: 'AOGF-1',
      totalValue: 300,
      sourceKey: 'legacy:2026:cash:4',
    });

    // Deterministic sourceKeys
    expect(first.donations.map((d) => d.sourceKey)).toEqual(
      second.donations.map((d) => d.sourceKey),
    );
    expect(first.reportedTotals).toEqual({ goods: 150, cash: 300 });
    expect(first.parsedTotals).toEqual({ goods: 150, cash: 300 });
  });
});
