import { describe, it, expect } from 'vitest';
import type { CharityRecord, DonationRecord } from '../src/shared/types';
import { escapeHtml, buildAnnualReceiptHtml } from '../src/shared/pdfTemplate';

describe('pdfTemplate', () => {
  it('escapes HTML special characters against XSS', () => {
    expect(escapeHtml(`<script>alert("xss")</script> & 'quote'`)).toBe(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;quote&#39;',
    );
  });

  it('builds a table-only receipt without flexbox or grid, escaping all user fields', () => {
    const charities: CharityRecord[] = [
      {
        charityId: 'c1',
        userId: 'u1',
        name: 'Goodwill <script>alert(1)</script>',
        address: '123 Main St & Suite "B"',
        ein: '58-1234567',
        defaultType: 'both',
        archived: false,
        createdAt: '2025-01-01T00:00:00Z',
      },
      {
        charityId: 'c2',
        userId: 'u1',
        name: 'Red Cross',
        address: '',
        ein: '',
        defaultType: 'cash',
        archived: false,
        createdAt: '2025-01-01T00:00:00Z',
      },
      {
        charityId: 'c-unused',
        userId: 'u1',
        name: 'Unused Charity With Zero Donations',
        address: '999 Empty Rd',
        ein: '11-1111111',
        defaultType: 'cash',
        archived: false,
        createdAt: '2025-01-01T00:00:00Z',
      },
    ];

    const donations: DonationRecord[] = [
      {
        donationId: 'd1',
        userId: 'u1',
        taxYear: 2025,
        charityId: 'c1',
        donationDate: '2025-03-10',
        type: 'goods',
        itemName: 'Jacket </td><img src=x onerror=alert(1)>',
        category: 'Clothing & Shoes',
        quality: 'High',
        quantity: 2,
        unitFmv: 15,
        paymentType: '',
        receiptRef: '',
        totalValue: 30,
        notes: 'Winter "bundle" & clean',
        sourceKey: '',
        createdAt: '2025-03-10T00:00:00Z',
        updatedAt: '2025-03-10T00:00:00Z',
      },
      {
        donationId: 'd2',
        userId: 'u1',
        taxYear: 2025,
        charityId: 'c1',
        donationDate: '2025-04-01',
        type: 'cash',
        itemName: '',
        category: '',
        quality: '',
        quantity: null,
        unitFmv: null,
        paymentType: 'Card',
        receiptRef: 'REC-<script>',
        totalValue: 100.5,
        notes: "Donor's matching gift",
        sourceKey: '',
        createdAt: '2025-04-01T00:00:00Z',
        updatedAt: '2025-04-01T00:00:00Z',
      },
      {
        donationId: 'd3',
        userId: 'u1',
        taxYear: 2025,
        charityId: 'c2',
        donationDate: '2025-06-15',
        type: 'cash',
        itemName: '',
        category: '',
        quality: '',
        quantity: null,
        unitFmv: null,
        paymentType: 'Check',
        receiptRef: '#204',
        totalValue: 500,
        notes: '',
        sourceKey: '',
        createdAt: '2025-06-15T00:00:00Z',
        updatedAt: '2025-06-15T00:00:00Z',
      },
    ];

    const html = buildAnnualReceiptHtml({
      taxYear: 2025,
      donorName: 'Brian <Admin>',
      donorEmail: 'brian+test@example.com',
      generatedDate: '2025-12-28',
      charities,
      donations,
    });

    // Must NOT use flex or grid for Apps Script PDF compatibility
    expect(html).not.toMatch(/display\s*:\s*(flex|inline-flex|grid|inline-grid)/i);
    expect(html).toContain('@page');
    expect(html).toContain('<table');

    // Escaped user fields
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<Admin>');
    expect(html).toContain('Goodwill &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('123 Main St &amp; Suite &quot;B&quot;');
    expect(html).toContain('Jacket &lt;/td&gt;&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('REC-&lt;script&gt;');
    expect(html).toContain('Brian &lt;Admin&gt;');

    // Unused charity excluded
    expect(html).not.toContain('Unused Charity With Zero Donations');

    // Totals & Executive summary values
    expect(html).toContain('$600.50'); // Total Cash (100.50 + 500.00)
    expect(html).toContain('$30.00');  // Total Non-Cash Goods
    expect(html).toContain('$630.50'); // Combined Deductible Total
    expect(html).toContain('$130.50'); // Goodwill charity subtotal
    expect(html).toContain('$500.00'); // Red Cross charity subtotal
    expect(html).toContain('58-1234567');

    // IRS $250 disclaimer
    expect(html).toMatch(/\$250/);
    expect(html).toMatch(/written acknowledgment/i);
  });

  it('renders comma-separated labels for multi-receipt cash and goods donations', () => {
    const charities: CharityRecord[] = [
      {
        charityId: 'c1',
        userId: 'u1',
        name: 'Goodwill',
        address: '',
        ein: '',
        defaultType: 'both',
        archived: false,
        createdAt: '',
      },
    ];
    const donations: DonationRecord[] = [
      {
        donationId: 'd1',
        userId: 'u1',
        taxYear: 2026,
        charityId: 'c1',
        donationDate: '2026-05-01',
        type: 'goods',
        itemName: 'Shirt',
        category: 'Clothing',
        quality: 'High',
        quantity: 2,
        unitFmv: 12,
        paymentType: '',
        receiptRef: 'drive:f1|page1.jpg\ndrive:f2|page2.jpg',
        totalValue: 24,
        notes: '',
        sourceKey: '',
        batchId: 'b-1',
        createdAt: '',
        updatedAt: '',
      },
      {
        donationId: 'd2',
        userId: 'u1',
        taxYear: 2026,
        charityId: 'c1',
        donationDate: '2026-05-02',
        type: 'cash',
        itemName: '',
        category: '',
        quality: '',
        quantity: null,
        unitFmv: null,
        paymentType: 'Card',
        receiptRef: 'drive:f3|cash_a.pdf\ncash_b.pdf',
        totalValue: 100,
        notes: '',
        sourceKey: '',
        createdAt: '',
        updatedAt: '',
      },
    ];
    const html = buildAnnualReceiptHtml({
      taxYear: 2026,
      donorName: 'Brian',
      donorEmail: 'brian@example.com',
      generatedDate: '2026-12-28',
      charities,
      donations,
    });
    expect(html).toContain('page1.jpg, page2.jpg');
    expect(html).toContain('cash_a.pdf, cash_b.pdf');
  });

  it('omits empty Receipt parenthesis when receiptRef contains only whitespace or newlines', () => {
    const html = buildAnnualReceiptHtml({
      taxYear: 2026,
      donorName: 'Brian',
      donorEmail: 'brian@example.com',
      generatedDate: '2026-12-28',
      charities: [
        {
          charityId: 'c1',
          userId: 'u1',
          name: 'Goodwill',
          address: '',
          ein: '',
          defaultType: 'both',
          archived: false,
          createdAt: '',
        },
      ],
      donations: [
        {
          donationId: 'd1',
          userId: 'u1',
          taxYear: 2026,
          charityId: 'c1',
          donationDate: '2026-05-01',
          type: 'goods',
          itemName: 'Shirt',
          category: 'Clothing',
          quality: 'High',
          quantity: 1,
          unitFmv: 12,
          paymentType: '',
          receiptRef: '   \n\r\n  ',
          totalValue: 12,
          notes: '',
          sourceKey: '',
          createdAt: '',
          updatedAt: '',
        },
      ],
    });
    expect(html).not.toContain('(Receipt:');
  });

  it('starts donation details immediately after totals without outer charity page-break-inside:avoid and uses high-contrast print banners', () => {
    const html = buildAnnualReceiptHtml({
      taxYear: 2026,
      donorName: 'Brian',
      donorEmail: 'brian@example.com',
      generatedDate: '2026-12-29',
      charities: [
        {
          charityId: 'c1',
          userId: 'u1',
          name: 'Goodwill',
          address: '3480 Financial Way',
          ein: '',
          defaultType: 'both',
          archived: false,
          createdAt: '',
        },
      ],
      donations: [
        {
          donationId: 'd1',
          userId: 'u1',
          taxYear: 2026,
          charityId: 'c1',
          donationDate: '2026-12-29',
          type: 'goods',
          itemName: 'Hoodie',
          category: "Men's Clothing",
          quality: 'High',
          quantity: 3,
          unitFmv: 18,
          paymentType: '',
          receiptRef: '',
          totalValue: 54,
          notes: '',
          sourceKey: '',
          batchId: 'b-1',
          createdAt: '',
          updatedAt: '',
        },
      ],
    });

    // Outer charity card must NOT block page breaks (which caused an almost-blank page 1)
    expect(html).not.toMatch(/<div[^>]*page-break-inside\s*:\s*avoid/i);
    // Repeated table headers & row-level break guards remain in place
    expect(html).toContain('display: table-header-group');
    expect(html).toMatch(/tr\s*\{[^}]*page-break-inside:\s*avoid/i);
    expect(html).toMatch(/page-break-after:\s*avoid/i);
    // Header & Grand Total banners must not rely on white text over stripped dark-green backgrounds
    expect(html).not.toMatch(/background:\s*#1b4332;\s*color:\s*#ffffff/i);
  });
});
