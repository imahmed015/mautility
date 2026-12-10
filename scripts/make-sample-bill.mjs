// Writes public/sample-bill.pdf: a made-up business electricity bill for the Bill X-ray's
// "Try a sample bill" button. The supplier, customer, address and meter number are all
// fictional (MPAN distributor ID 99 doesn't exist), and every page says SAMPLE.
//
// It's written to trip several checks at once: small usage charged 20% VAT and CCL, an
// estimated reading, and out-of-contract rates. Run with: node scripts/make-sample-bill.mjs
import { writeFileSync } from 'node:fs';

const W = 595; // A4 in points
const H = 842;

// [x, y-from-top, size, bold?, text]. Text uses WinAnsi encoding (£ is written as \243).
const text = [
  [50, 70, 20, true, 'Example Energy Co.'],
  [50, 90, 9, false, 'SAMPLE BILL - not a real supplier or account'],
  [400, 70, 10, true, 'Your electricity bill'],
  [400, 86, 9, false, 'Bill date: 05/11/2026'],
  [400, 100, 9, false, 'Account number: 00000000'],

  [50, 150, 10, true, 'The Corner Cafe'],
  [50, 164, 9, false, '1 Sample Street'],
  [50, 178, 9, false, 'Anytown AB1 2CD'],

  [50, 230, 11, true, 'Supply details'],
  [50, 250, 9, false, 'Supply address: 1 Sample Street, Anytown AB1 2CD'],
  [50, 264, 9, false, 'MPAN: 99 9999 9999 999'],
  [50, 278, 9, false, 'Tariff: Out-of-contract (deemed) rates'],
  [50, 292, 9, false, 'Billing period: 01/10/2026 to 31/10/2026'],

  [50, 340, 11, true, 'Meter readings'],
  [50, 360, 9, true, 'Date'],
  [180, 360, 9, true, 'Reading'],
  [300, 360, 9, true, 'Read type'],
  [50, 376, 9, false, '01/10/2026'],
  [180, 376, 9, false, '45,210'],
  [300, 376, 9, false, 'Actual'],
  [50, 392, 9, false, '31/10/2026'],
  [180, 392, 9, false, '45,960'],
  [300, 392, 9, false, 'Estimated (E)'],
  [50, 410, 9, false, 'Units used this period: 750 kWh'],

  [50, 460, 11, true, 'Your charges'],
  [50, 482, 9, false, 'Electricity'],
  [220, 482, 9, false, '750 kWh @ 28.40p/kWh'],
  [480, 482, 9, false, '\\243213.00'],
  [50, 498, 9, false, 'Standing charge'],
  [220, 498, 9, false, '31 days @ 65.00p/day'],
  [480, 498, 9, false, '\\24320.15'],
  [50, 514, 9, false, 'Climate Change Levy'],
  [220, 514, 9, false, '750 kWh @ 0.775p/kWh'],
  [480, 514, 9, false, '\\2435.81'],
  [50, 536, 9, true, 'Subtotal'],
  [480, 536, 9, true, '\\243238.96'],
  [50, 552, 9, false, 'VAT @ 20%'],
  [480, 552, 9, false, '\\24347.79'],
  [50, 576, 11, true, 'Total to pay'],
  [480, 576, 11, true, '\\243286.75'],

  [50, 640, 8, false, 'Estimated annual consumption is shown on your annual statement.'],
  [50, 654, 8, false, 'This is a sample document made for demonstration. It does not relate to any real person, business or supply.'],
];

const esc = (s) => s.replace(/\(/g, '\\(').replace(/\)/g, '\\)');

let content = '';
// Header bar and charges box (light fills)
content += '0.04 0.12 0.27 rg 0 802 595 40 re f\n';
content += '0.95 0.96 0.98 rg 40 250 515 140 re f\n';
// Diagonal SAMPLE watermark
content += 'q 0.9 0.9 0.9 rg BT /F2 110 Tf 0.707 0.707 -0.707 0.707 150 250 Tm (SAMPLE) Tj ET Q\n';
content += '0 0 0 rg\n';
for (const [x, y, size, bold, str] of text) {
  content += `BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${H - y} Td (${esc(str)}) Tj ET\n`;
}

const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>`,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}endstream`,
];

let pdf = '%PDF-1.4\n';
const offsets = [];
objects.forEach((body, i) => {
  offsets.push(Buffer.byteLength(pdf, 'latin1'));
  pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
});
const xref = Buffer.byteLength(pdf, 'latin1');
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
pdf += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

writeFileSync('public/sample-bill.pdf', Buffer.from(pdf, 'latin1'));
console.log('Wrote public/sample-bill.pdf');
