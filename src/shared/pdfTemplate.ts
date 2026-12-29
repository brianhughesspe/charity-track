import type { CharityRecord, DonationRecord } from './types';
import { parseReceiptRefs } from './receiptRef';

export function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(n: number): string {
  const safe = Number.isFinite(n) ? n : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe).toFixed(2);
  const [intPart, decPart] = abs.split('.');
  const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}$${withCommas}.${decPart}`;
}

export function buildAnnualReceiptHtml(input: {
  taxYear: number;
  donorName: string;
  donorEmail: string;
  generatedDate: string;
  charities: CharityRecord[];
  donations: DonationRecord[];
}): string {
  const charityMap = new Map<string, CharityRecord>();
  for (const c of input.charities) {
    charityMap.set(c.charityId, c);
  }

  const grouped = new Map<
    string,
    { charity: CharityRecord; cash: DonationRecord[]; goods: DonationRecord[] }
  >();

  let totalCash = 0;
  let totalGoods = 0;

  for (const d of input.donations) {
    let bucket = grouped.get(d.charityId);
    if (!bucket) {
      const charity: CharityRecord = charityMap.get(d.charityId) ?? {
        charityId: d.charityId,
        userId: d.userId,
        name: 'Unknown Charity',
        address: '',
        ein: '',
        defaultType: 'both',
        archived: false,
        createdAt: '',
      };
      bucket = { charity, cash: [], goods: [] };
      grouped.set(d.charityId, bucket);
    }
    if (d.type === 'cash') {
      bucket.cash.push(d);
      totalCash += d.totalValue;
    } else {
      bucket.goods.push(d);
      totalGoods += d.totalValue;
    }
  }

  const combinedTotal = totalCash + totalGoods;
  const sections = Array.from(grouped.values()).sort((a, b) =>
    a.charity.name.localeCompare(b.charity.name),
  );

  const charitySectionsHtml = sections
    .map(({ charity, cash, goods }) => {
      cash.sort((a, b) => a.donationDate.localeCompare(b.donationDate));
      goods.sort((a, b) => a.donationDate.localeCompare(b.donationDate));

      const cashSubtotal = cash.reduce((sum, d) => sum + d.totalValue, 0);
      const goodsSubtotal = goods.reduce((sum, d) => sum + d.totalValue, 0);
      const charityTotal = cashSubtotal + goodsSubtotal;

      const metaParts: string[] = [];
      if (charity.address) metaParts.push(escapeHtml(charity.address));
      if (charity.ein) metaParts.push(`EIN: ${escapeHtml(charity.ein)}`);

      const cashTableHtml =
        cash.length === 0
          ? ''
          : `
      <div style="margin-top:8px;">
        <div style="font-size:11px;font-weight:700;color:#1b4332;text-transform:uppercase;letter-spacing:0.4px;margin-bottom:4px;page-break-after:avoid;break-after:avoid;">Cash Contributions</div>
        <table width="100%" cellpadding="5" cellspacing="0" style="border-collapse:collapse;font-size:11px;margin-bottom:8px;">
          <thead>
            <tr style="background:#f1f5f9;border-bottom:1px solid #cbd5e1;text-align:left;">
              <th style="width:14%;padding:5px 6px;">Date</th>
              <th style="width:14%;padding:5px 6px;">Method</th>
              <th style="width:20%;padding:5px 6px;">Receipt Ref</th>
              <th style="width:36%;padding:5px 6px;">Notes</th>
              <th style="width:16%;padding:5px 6px;text-align:right;">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${cash
              .map(
                (d) => `
            <tr style="border-bottom:1px solid #e2e8f0;">
              <td style="padding:5px 6px;">${escapeHtml(d.donationDate)}</td>
              <td style="padding:5px 6px;">${escapeHtml(d.paymentType || 'Other')}</td>
              <td style="padding:5px 6px;">${escapeHtml(parseReceiptRefs(d.receiptRef).map((r) => r.label).join(', ') || '—')}</td>
              <td style="padding:5px 6px;">${escapeHtml(d.notes || '')}</td>
              <td style="padding:5px 6px;text-align:right;font-weight:600;">${formatMoney(d.totalValue)}</td>
            </tr>`,
              )
              .join('')}
            <tr style="background:#f8fafc;">
              <td colspan="4" style="padding:5px 6px;text-align:right;font-weight:700;color:#334155;">Cash Subtotal:</td>
              <td style="padding:5px 6px;text-align:right;font-weight:700;color:#0f172a;">${formatMoney(cashSubtotal)}</td>
            </tr>
          </tbody>
        </table>
      </div>`;

      const goodsTableHtml =
        goods.length === 0
          ? ''
          : `
      <div style="margin-top:8px;">
        <div style="font-size:11px;font-weight:700;color:#1b4332;text-transform:uppercase;letter-spacing:0.4px;margin-bottom:4px;page-break-after:avoid;break-after:avoid;">Non-Cash (Goods) Contributions</div>
        <table width="100%" cellpadding="5" cellspacing="0" style="border-collapse:collapse;font-size:11px;margin-bottom:8px;">
          <thead>
            <tr style="background:#f1f5f9;border-bottom:1px solid #cbd5e1;text-align:left;">
              <th style="width:13%;padding:5px 6px;">Date</th>
              <th style="width:28%;padding:5px 6px;">Item Description</th>
              <th style="width:17%;padding:5px 6px;">Category</th>
              <th style="width:10%;padding:5px 6px;">Quality</th>
              <th style="width:8%;padding:5px 6px;text-align:right;">Qty</th>
              <th style="width:12%;padding:5px 6px;text-align:right;">Unit FMV</th>
              <th style="width:12%;padding:5px 6px;text-align:right;">Value</th>
            </tr>
          </thead>
          <tbody>
            ${goods
              .map((d) => {
                const receiptLabels = parseReceiptRefs(d.receiptRef)
                  .map((r) => r.label)
                  .join(', ');
                return `
            <tr style="border-bottom:1px solid #e2e8f0;">
              <td style="padding:5px 6px;">${escapeHtml(d.donationDate)}</td>
              <td style="padding:5px 6px;">${escapeHtml(d.itemName)}${receiptLabels ? ` <span style="color:#64748b;font-size:10px;">(Receipt: ${escapeHtml(receiptLabels)})</span>` : ''}</td>
              <td style="padding:5px 6px;">${escapeHtml(d.category || 'General')}</td>
              <td style="padding:5px 6px;">${escapeHtml(d.quality || 'Custom')}</td>
              <td style="padding:5px 6px;text-align:right;">${d.quantity ?? 1}</td>
              <td style="padding:5px 6px;text-align:right;">${d.unitFmv !== null ? formatMoney(d.unitFmv) : '—'}</td>
              <td style="padding:5px 6px;text-align:right;font-weight:600;">${formatMoney(d.totalValue)}</td>
            </tr>`;
              })
              .join('')}
            <tr style="background:#f8fafc;">
              <td colspan="6" style="padding:5px 6px;text-align:right;font-weight:700;color:#334155;">Goods Subtotal:</td>
              <td style="padding:5px 6px;text-align:right;font-weight:700;color:#0f172a;">${formatMoney(goodsSubtotal)}</td>
            </tr>
          </tbody>
        </table>
      </div>`;

      return `
    <div style="margin-bottom:18px;border:1px solid #cbd5e1;border-radius:4px;padding:10px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-bottom:6px;page-break-after:avoid;break-after:avoid;">
        <tr>
          <td style="vertical-align:top;">
            <div style="font-size:14px;font-weight:700;color:#0f172a;">${escapeHtml(charity.name)}</div>
            ${
              metaParts.length > 0
                ? `<div style="font-size:11px;color:#475569;margin-top:2px;">${metaParts.join(' &nbsp;|&nbsp; ')}</div>`
                : ''
            }
          </td>
          <td style="vertical-align:top;text-align:right;white-space:nowrap;">
            <div style="font-size:10px;color:#64748b;text-transform:uppercase;">Charity Total</div>
            <div style="font-size:14px;font-weight:700;color:#1b4332;">${formatMoney(charityTotal)}</div>
          </td>
        </tr>
      </table>
      ${cashTableHtml}
      ${goodsTableHtml}
    </div>`;
    })
    .join('');

  const emptyHtml =
    sections.length === 0
      ? `<p style="font-size:12px;color:#475569;padding:16px 0;">No charitable donations recorded for tax year ${input.taxYear}.</p>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>CharityTrack ${input.taxYear} Charitable Contribution Summary</title>
  <style>
    @page {
      size: letter;
      margin: 0.55in;
    }
    body {
      font-family: 'Helvetica Neue', Arial, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      font-size: 12px;
      line-height: 1.4;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    thead {
      display: table-header-group;
    }
    tr {
      page-break-inside: avoid;
      break-inside: avoid;
    }
  </style>
</head>
<body>
  <table width="100%" cellpadding="12" cellspacing="0" style="border-collapse:collapse;background:#ecfdf5;color:#0f172a;border:1px solid #a7f3d0;border-top:3px solid #1b4332;margin-bottom:14px;">
    <tr>
      <td style="vertical-align:middle;background:#ecfdf5;">
        <div style="font-size:18px;font-weight:700;letter-spacing:0.2px;color:#1b4332;">CharityTrack — ${input.taxYear} Charitable Contribution Summary</div>
        <div style="font-size:11px;color:#334155;margin-top:2px;">Annual Tax Preparation &amp; Deduction Record</div>
      </td>
      <td style="vertical-align:middle;text-align:right;font-size:11px;color:#0f172a;background:#ecfdf5;">
        <div><strong>Donor:</strong> ${escapeHtml(input.donorName)}</div>
        <div><strong>Email:</strong> ${escapeHtml(input.donorEmail)}</div>
        <div><strong>Generated:</strong> ${escapeHtml(input.generatedDate)}</div>
      </td>
    </tr>
  </table>

  <table width="100%" cellpadding="8" cellspacing="0" style="border-collapse:collapse;border:1px solid #cbd5e1;background:#f8fafc;margin-bottom:18px;">
    <tr>
      <td width="20%" style="border-right:1px solid #cbd5e1;text-align:center;">
        <div style="font-size:10px;color:#64748b;text-transform:uppercase;">Total Cash</div>
        <div style="font-size:15px;font-weight:700;color:#0f172a;margin-top:2px;">${formatMoney(totalCash)}</div>
      </td>
      <td width="20%" style="border-right:1px solid #cbd5e1;text-align:center;">
        <div style="font-size:10px;color:#64748b;text-transform:uppercase;">Total Non-Cash Goods</div>
        <div style="font-size:15px;font-weight:700;color:#0f172a;margin-top:2px;">${formatMoney(totalGoods)}</div>
      </td>
      <td width="24%" style="border-right:1px solid #cbd5e1;text-align:center;background:#ecfdf5;">
        <div style="font-size:10px;color:#1b4332;text-transform:uppercase;font-weight:700;">Combined Deductible Total</div>
        <div style="font-size:16px;font-weight:700;color:#1b4332;margin-top:2px;">${formatMoney(combinedTotal)}</div>
      </td>
      <td width="18%" style="border-right:1px solid #cbd5e1;text-align:center;">
        <div style="font-size:10px;color:#64748b;text-transform:uppercase;">Charities</div>
        <div style="font-size:15px;font-weight:700;color:#0f172a;margin-top:2px;">${sections.length}</div>
      </td>
      <td width="18%" style="text-align:center;">
        <div style="font-size:10px;color:#64748b;text-transform:uppercase;">Entries</div>
        <div style="font-size:15px;font-weight:700;color:#0f172a;margin-top:2px;">${input.donations.length}</div>
      </td>
    </tr>
  </table>

  ${emptyHtml}
  ${charitySectionsHtml}

  <table width="100%" cellpadding="8" cellspacing="0" style="border-collapse:collapse;background:#ecfdf5;color:#1b4332;border:1px solid #a7f3d0;border-top:2px solid #1b4332;margin-top:8px;margin-bottom:14px;page-break-inside:avoid;break-inside:avoid;">
    <tr>
      <td style="font-size:13px;font-weight:700;color:#0f172a;background:#ecfdf5;">Grand Total (${input.taxYear} Tax Year)</td>
      <td style="font-size:15px;font-weight:700;text-align:right;color:#1b4332;background:#ecfdf5;">${formatMoney(combinedTotal)}</td>
    </tr>
  </table>

  <table width="100%" cellpadding="8" cellspacing="0" style="border-collapse:collapse;border-top:1px solid #cbd5e1;font-size:10px;color:#475569;">
    <tr>
      <td>
        <strong>IRS Substantiation Notice ($250+ Written Acknowledgment):</strong> Under IRC §170(f)(8), a donor cannot claim a tax deduction for any single contribution of $250 or more without a contemporaneous written acknowledgment from the recipient qualified 501(c)(3) organization stating the amount of cash or a description of property contributed and whether any goods or services were provided in exchange. Non-cash item fair market values (FMV) reflect donor-selected valuations from the valuation guide or custom estimates. Retain original charity receipts and Form 8283 documentation (if total non-cash deductions exceed $500) with your tax records.
      </td>
    </tr>
  </table>
</body>
</html>`;
}
