// Bill X-ray: reads the text of a business energy bill and explains what's on it.
//
// Everything here is pure, synchronous logic over text positions that pdf.js has already
// extracted in the visitor's browser (see components/BillXray.tsx). Nothing is sent anywhere.
//
// Compliance: this explains and flags; it never quotes. No prices, rates or savings figures
// of our own: the only numbers shown are ones read off the visitor's own bill, plus the
// published HMRC de minimis thresholds.

/** One piece of text on the bill, in PDF points with a top-left origin. */
export interface TextBox {
  str: string;
  page: number; // 0-based
  x: number;
  y: number; // top edge
  w: number;
  h: number;
}

interface Line {
  page: number;
  text: string;
  /** Character offset in `text` where each box starts and ends. */
  spans: { box: TextBox; start: number; end: number }[];
}

export type Tone = 'flag' | 'check' | 'info' | 'ok';

export interface Finding {
  id: string;
  tone: Tone;
  title: string;
  body: string;
  /** The text on the bill this finding is about (highlighted on the page). */
  boxes: TextBox[];
  link?: { href: string; label: string };
}

export type Fuel = 'electricity' | 'gas' | 'both' | 'unknown';

export interface BillFacts {
  fuel: Fuel;
  periodDays?: number;
  kwh?: number;
  kwhPerDay?: number;
  /** True when kWh per day came from an annual figure rather than this bill's usage. */
  kwhPerDayFromAnnual?: boolean;
  /** An annual consumption figure printed on the bill (EAC, AQ, "annual consumption"). */
  annualKwh?: number;
  /** Unit rates charged on this bill, e.g. day and night, in pence per kWh. */
  unitRates: { label?: string; pence: number }[];
  vatRates: number[];
  ccl: 'charged' | 'exempt' | 'not-found';
  estimatedReads: boolean;
  outOfContract: boolean;
  contractEnd?: Date;
  standingChargePence?: number;
  meterNumber?: { kind: 'MPAN' | 'MPRN'; value: string };
}

export interface BillReport {
  /** False when the PDF had no readable text (usually a scan or photo). */
  readable: boolean;
  facts: BillFacts;
  findings: Finding[];
}

// HMRC de minimis: business supplies at or below these levels get 5% VAT and no CCL.
// (VAT Notice 701/19: 1,000 kWh a month of electricity, 4,397 kWh a month of gas.)
export const DE_MINIMIS_KWH_PER_DAY = { electricity: 33, gas: 145 } as const;

// ---------------------------------------------------------------------------------------
// Text into lines

export function groupLines(boxes: TextBox[]): Line[] {
  const sorted = boxes
    .filter((b) => b.str.trim() !== '')
    .sort((a, b) => a.page - b.page || a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x);

  const rows: TextBox[][] = [];
  for (const box of sorted) {
    const mid = box.y + box.h / 2;
    const row = rows.at(-1);
    const rowMid = row ? row[0].y + row[0].h / 2 : 0;
    if (row && row[0].page === box.page && Math.abs(mid - rowMid) <= Math.max(2, Math.min(box.h, row[0].h) * 0.5)) {
      row.push(box);
    } else {
      rows.push([box]);
    }
  }

  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let text = '';
    const spans: Line['spans'] = [];
    let prevEnd: number | undefined;
    for (const box of row) {
      if (prevEnd !== undefined && box.x - prevEnd > 0.5 && !text.endsWith(' ')) text += ' ';
      const start = text.length;
      text += box.str;
      spans.push({ box, start, end: text.length });
      prevEnd = box.x + box.w;
    }
    return { page: row[0].page, text, spans };
  });
}

/** The boxes covering characters [start, end) of a line. */
function boxesFor(line: Line, start = 0, end = line.text.length): TextBox[] {
  return line.spans.filter((s) => s.start < end && s.end > start).map((s) => s.box);
}

// ---------------------------------------------------------------------------------------
// Small parsers

const num = (s: string) => Number(s.replace(/,/g, ''));

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATE_RE =
  /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b|\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})\b/gi;

function parseDate(m: RegExpMatchArray): Date | undefined {
  let day: number, month: number, year: number;
  if (m[1]) {
    day = Number(m[1]);
    month = Number(m[2]) - 1;
    year = Number(m[3]);
    if (year < 100) year += 2000;
  } else {
    day = Number(m[4]);
    month = MONTHS.indexOf(m[5].slice(0, 3).toLowerCase());
    year = Number(m[6]);
  }
  if (month < 0 || month > 11 || day < 1 || day > 31 || year < 2000 || year > 2100) return undefined;
  const d = new Date(Date.UTC(year, month, day));
  return d.getUTCDate() === day ? d : undefined; // rejects 31/02 etc.
}

function datesIn(text: string): { date: Date; index: number; length: number }[] {
  return [...text.matchAll(DATE_RE)].flatMap((m) => {
    const date = parseDate(m);
    return date ? [{ date, index: m.index!, length: m[0].length }] : [];
  });
}

const DAY_MS = 86_400_000;
const fmtDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const fmtNum = (n: number, dp = 0) => n.toLocaleString('en-GB', { maximumFractionDigits: dp });

// A quantity of kWh: "750 kWh", "1,234.5kWh". Not a rate like "24.50p/kWh" (the "p/" sits
// between the number and "kWh", so it can't match).
const KWH_QTY_RE = /(?<![\d.,])(\d[\d,]*(?:\.\d+)?)\s*kwh\b/gi;
const PENCE_RATE_RE = /\d+(?:\.\d+)?\s*p\s*(?:\/|per)\s*kwh|(?:@|at|x|×)\s*\d+(?:\.\d+)?\s*p\b/i;
// The same, capturing the number: "28.40p/kWh" or "@ 28.40p".
const UNIT_RATE_RE = /(\d+(?:\.\d+)?)\s*p\s*(?:\/|per)\s*kwh|(?:@|at|x|×)\s*(\d+(?:\.\d+)?)\s*p\b/i;

// ---------------------------------------------------------------------------------------
// Analysis

export function analyseBill(boxes: TextBox[], today = new Date()): BillReport {
  const lines = groupLines(boxes);
  const all = lines.map((l) => l.text).join('\n');
  const facts: BillFacts = { fuel: 'unknown', unitRates: [], vatRates: [], ccl: 'not-found', estimatedReads: false, outOfContract: false };
  const findings: Finding[] = [];

  if (all.replace(/\s/g, '').length < 40) {
    return { readable: false, facts, findings };
  }

  // --- Fuel -----------------------------------------------------------------------------
  const count = (re: RegExp) => (all.match(re) ?? []).length;
  const elec = count(/\bmpan\b|electricity|\bkva\b|\bday units\b|\bnight units\b/gi);
  const gas = count(/\bmprn\b|\bgas\b|calorific|\bm3\b|m³|cubic (?:metres|feet)|volume correction/gi);
  facts.fuel = elec && gas ? (Math.min(elec, gas) * 3 < Math.max(elec, gas) ? (elec > gas ? 'electricity' : 'gas') : 'both') : elec ? 'electricity' : gas ? 'gas' : 'unknown';

  // --- Meter number ---------------------------------------------------------------------
  for (const line of lines) {
    const m = line.text.match(/\b(mpan|mprn|supply number|meter point (?:administration |reference )?number)\b[^\d]{0,20}((?:\d[\s-]?){6,21}\d)/i);
    if (!m) continue;
    const digits = m[2].replace(/\D/g, '');
    const kind = /mprn|reference/i.test(m[1]) || (digits.length <= 10 && facts.fuel === 'gas') ? 'MPRN' : 'MPAN';
    facts.meterNumber = { kind, value: m[2].trim() };
    findings.push({
      id: 'meter',
      tone: 'info',
      title: `Your ${kind} is here`,
      body:
        kind === 'MPAN'
          ? 'This number identifies your electricity supply point. Any supplier or broker needs it to quote or switch you, so it\'s handy to have to hand.'
          : 'This number identifies your gas supply point. Any supplier or broker needs it to quote or switch you, so it\'s handy to have to hand.',
      boxes: boxesFor(line, m.index!, m.index! + m[0].length),
      link: { href: '/guides/mpan-mprn-numbers/', label: 'What MPAN and MPRN numbers mean' },
    });
    break;
  }

  // --- Billing period -------------------------------------------------------------------
  let periodLine: { line: Line; start: number; end: number } | undefined;
  const periodCandidates = lines
    .map((line) => {
      const ds = datesIn(line.text);
      if (ds.length < 2) return undefined;
      const [a, b] = ds;
      const between = line.text.slice(a.index + a.length, b.index);
      if (!/^\s*(?:to|-|–|—|until|till)\s*$/i.test(between)) return undefined;
      const days = Math.round((b.date.getTime() - a.date.getTime()) / DAY_MS) + 1;
      if (days < 1 || days > 400) return undefined;
      const score = /period|billing|from|charges for|supply/i.test(line.text) ? 2 : 1;
      return { line, days, start: a.index, end: b.index + b.length, score };
    })
    .filter((c) => c !== undefined)
    .sort((a, b) => b.score - a.score);
  if (periodCandidates[0]) {
    facts.periodDays = periodCandidates[0].days;
    periodLine = periodCandidates[0];
  }

  // --- Standing charge (its "N days" is the most reliable period length) ----------------
  for (const line of lines) {
    if (!/standing/i.test(line.text)) continue;
    const days = line.text.match(/(\d{1,3})\s*days?\b/i);
    const rate = line.text.match(/(\d+(?:\.\d+)?)\s*p\s*(?:\/|per)\s*day|(?:@|at|x|×)\s*(\d+(?:\.\d+)?)\s*p\b/i);
    if (days && Number(days[1]) > 0 && Number(days[1]) <= 400) facts.periodDays = Number(days[1]);
    if (rate) {
      facts.standingChargePence = Number(rate[1] ?? rate[2]);
      findings.push({
        id: 'standing',
        tone: 'info',
        title: `Standing charge: ${fmtNum(facts.standingChargePence, 3)}p a day`,
        body:
          "This is a fixed daily fee you pay however little you use, even if the premises is closed. Standing charges differ a lot between suppliers and contracts, so it's worth comparing alongside the unit rate rather than looking at the unit rate alone.",
        boxes: boxesFor(line),
      });
    }
    break;
  }

  // --- Consumption ----------------------------------------------------------------------
  const annualRe = /annual|\beac\b|\baq\b|per year|a year|yearly|12 months/i;
  let totalKwh: number | undefined;
  let summedKwh = 0;
  const kwhBoxes: TextBox[] = [];
  let annualKwh: number | undefined;
  for (const line of lines) {
    const qtys = [...line.text.matchAll(KWH_QTY_RE)];
    if (!qtys.length) continue;
    if (annualRe.test(line.text)) {
      annualKwh ??= num(qtys[0][1]);
      continue;
    }
    if (/climate change levy|\bccl\b/i.test(line.text)) continue; // CCL lines repeat the usage
    if (/total|consumption|units used|energy used|usage/i.test(line.text) && totalKwh === undefined && !PENCE_RATE_RE.test(line.text)) {
      totalKwh = num(qtys[0][1]);
      kwhBoxes.push(...boxesFor(line, qtys[0].index!, qtys[0].index! + qtys[0][0].length));
    } else if (PENCE_RATE_RE.test(line.text)) {
      summedKwh += num(qtys[0][1]);
      kwhBoxes.push(...boxesFor(line, qtys[0].index!, qtys[0].index! + qtys[0][0].length));
      const rate = line.text.match(UNIT_RATE_RE);
      const pence = rate ? Number(rate[1] ?? rate[2]) : NaN;
      if (pence > 0 && pence < 500 && !facts.unitRates.some((r) => r.pence === pence)) {
        const label = line.text.match(/\b(day|night|peak|off[\s-]?peak|evening|weekend)\b/i)?.[1].toLowerCase();
        facts.unitRates.push({ label, pence });
      }
    }
  }
  facts.annualKwh = annualKwh;
  facts.kwh = totalKwh ?? (summedKwh > 0 ? summedKwh : undefined);
  if (facts.kwh && facts.periodDays) {
    facts.kwhPerDay = facts.kwh / facts.periodDays;
  } else if (annualKwh) {
    facts.kwhPerDay = annualKwh / 365;
    facts.kwhPerDayFromAnnual = true;
  }

  // --- VAT ------------------------------------------------------------------------------
  const vatBoxes: TextBox[] = [];
  for (const line of lines) {
    if (!/\bvat\b/i.test(line.text) || /vat (?:reg|registration|number|no\b)/i.test(line.text)) continue;
    for (const m of line.text.matchAll(/(\d{1,2}(?:\.\d+)?)\s*%/g)) {
      const rate = Number(m[1]);
      if (rate !== 5 && rate !== 20) continue;
      if (!facts.vatRates.includes(rate)) facts.vatRates.push(rate);
      vatBoxes.push(...boxesFor(line));
    }
  }
  facts.vatRates.sort((a, b) => a - b);

  // --- Climate Change Levy --------------------------------------------------------------
  const cclBoxes: TextBox[] = [];
  for (const line of lines) {
    if (!/climate change levy|\bccl\b/i.test(line.text)) continue;
    if (/exempt|not applicable|\bn\/a\b|relief/i.test(line.text)) {
      if (facts.ccl === 'not-found') facts.ccl = 'exempt';
    } else if (/£\s*\d|\d+(?:\.\d+)?\s*p\b|\d+\.\d{2}\b/.test(line.text)) {
      facts.ccl = 'charged';
    }
    cclBoxes.push(...boxesFor(line));
  }

  // --- VAT and CCL findings, judged against the de minimis threshold --------------------
  const singleFuel = facts.fuel === 'electricity' || facts.fuel === 'gas' ? facts.fuel : undefined;
  const threshold = singleFuel ? DE_MINIMIS_KWH_PER_DAY[singleFuel] : undefined;
  const perDay = facts.kwhPerDay;
  const usageText =
    perDay !== undefined
      ? facts.kwhPerDayFromAnnual
        ? `Your bill's annual figure works out at about ${fmtNum(perDay)} kWh a day.`
        : `This bill shows ${fmtNum(facts.kwh!)} kWh over ${facts.periodDays} days, about ${fmtNum(perDay)} kWh a day.`
      : '';
  const belowThreshold = perDay !== undefined && threshold !== undefined && perDay <= threshold;
  const charityNote =
    'Charities using energy for non-business purposes, and premises used as a home, can also qualify for 5% VAT and no CCL with the right declaration.';

  if (facts.vatRates.includes(20) && !facts.vatRates.includes(5) && belowThreshold) {
    findings.push({
      id: 'vat',
      tone: 'flag',
      title: 'You may be paying too much VAT',
      body: `${usageText} Business ${singleFuel} use at or below ${threshold} kWh a day is normally charged the reduced 5% VAT rate, but this bill charges 20%. It's worth asking your supplier to check, and whether they can correct past bills.`,
      boxes: [...vatBoxes, ...kwhBoxes],
      link: { href: '/contact/?service=Electricity,Gas', label: 'Ask us to check it for you' },
    });
  } else if (facts.vatRates.includes(5) && !facts.vatRates.includes(20) && threshold !== undefined && perDay !== undefined && !belowThreshold) {
    findings.push({
      id: 'vat',
      tone: 'check',
      title: '5% VAT, but your usage looks above the small-user limit',
      body: `${usageText} The reduced 5% rate usually applies to business ${singleFuel} use up to ${threshold} kWh a day. That's fine if you're a charity or the premises is partly a home; otherwise it's worth checking, as a supplier can back-bill VAT that should have been charged.`,
      boxes: [...vatBoxes, ...kwhBoxes],
    });
  } else if (facts.vatRates.length === 2) {
    findings.push({
      id: 'vat',
      tone: 'info',
      title: 'This bill splits VAT between 5% and 20%',
      body: 'That usually means part of the supply is treated as qualifying use (for example, part home or part charity) and part as business use. Make sure the split matches how the premises is really used.',
      boxes: vatBoxes,
    });
  } else if (facts.vatRates.length === 1) {
    const rate = facts.vatRates[0];
    findings.push({
      id: 'vat',
      tone: perDay !== undefined && threshold !== undefined ? 'ok' : 'info',
      title: `VAT is charged at ${rate}%`,
      body:
        perDay !== undefined && threshold !== undefined
          ? `${usageText} That fits a ${rate}% rate for business ${singleFuel}. ${rate === 20 ? charityNote : ''}`.trim()
          : `Business energy is charged 20% VAT, unless use is small (up to ${DE_MINIMIS_KWH_PER_DAY.electricity} kWh a day of electricity or ${DE_MINIMIS_KWH_PER_DAY.gas} kWh a day of gas), in which case it's 5%. We couldn't work out your daily usage from this bill to check which applies. ${charityNote}`,
      boxes: vatBoxes,
    });
  }

  if (facts.ccl === 'charged') {
    findings.push(
      belowThreshold
        ? {
            id: 'ccl',
            tone: 'flag',
            title: 'Climate Change Levy is being charged on small usage',
            body: `CCL is a government tax on business energy, but supplies at or below the de minimis level (${threshold} kWh a day of ${singleFuel}) are normally excluded from it. ${usageText}`,
            boxes: cclBoxes,
          }
        : {
            id: 'ccl',
            tone: 'info',
            title: 'Climate Change Levy is charged',
            body: `CCL is a government tax on business energy and is correct for most businesses. ${charityNote}`,
            boxes: cclBoxes,
          },
    );
  } else if (facts.ccl === 'exempt') {
    findings.push({
      id: 'ccl',
      tone: 'ok',
      title: 'No Climate Change Levy',
      body: "This bill shows your supply as exempt from CCL. If that's because of small usage or charity status, it's worth keeping your supplier's declaration up to date.",
      boxes: cclBoxes,
    });
  }

  // --- Out of contract / deemed rates ---------------------------------------------------
  const deemedRe = /\bdeemed\b|out[\s-]of[\s-]contract|standard variable|variable (?:business )?(?:tariff|rates?|price)|roll[\s-]?over|evergreen/i;
  const deemedLine = lines.find((l) => deemedRe.test(l.text));
  if (deemedLine) {
    facts.outOfContract = true;
    const m = deemedLine.text.match(deemedRe)!;
    findings.push({
      id: 'deemed',
      tone: 'flag',
      title: 'This looks like an out-of-contract rate',
      body: "Deemed, rollover and out-of-contract rates apply when no fixed contract is in place, and they're usually much higher than a fixed contract. You don't normally need to wait for an end date to move off them.",
      boxes: boxesFor(deemedLine, m.index!, m.index! + m[0].length),
      link: { href: '/guides/business-energy-renewals/', label: 'How business energy renewals work' },
    });
  }

  // --- Estimated readings ---------------------------------------------------------------
  const estRe = /\bestimated?\b|\(e\)|\best\.?(?=\s|$)/i;
  const estLines = lines.filter((l) => estRe.test(l.text) && !annualRe.test(l.text) && !/estimated (?:annual|yearly)|\beac\b/i.test(l.text));
  if (estLines.length) {
    facts.estimatedReads = true;
    findings.push({
      id: 'estimated',
      tone: 'check',
      title: 'Some readings are estimated',
      body: "Estimated bills can drift a long way from what you've really used, in either direction. Send your supplier an up-to-date meter reading (a dated photo of the meter is ideal) so the next bill is corrected.",
      boxes: estLines.flatMap((l) => {
        const m = l.text.match(estRe)!;
        return boxesFor(l, m.index!, m.index! + m[0].length);
      }),
    });
  }

  // --- Contract end date ----------------------------------------------------------------
  for (const line of lines) {
    if (!/(contract|tariff|fixed|agreement|price)/i.test(line.text) || !/(end|expir|until|renew)/i.test(line.text)) continue;
    const d = datesIn(line.text)[0];
    if (!d) continue;
    facts.contractEnd = d.date;
    const monthsLeft = (d.date.getUTCFullYear() - today.getFullYear()) * 12 + (d.date.getUTCMonth() - today.getMonth());
    const when = fmtDate(d.date);
    const finding: Omit<Finding, 'tone' | 'title' | 'body'> = { id: 'contract-end', boxes: boxesFor(line, d.index, d.index + d.length) };
    if (monthsLeft < 0) {
      findings.push({ ...finding, tone: 'flag', title: `Your contract ended on ${when}`, body: "If you haven't agreed a new one, you may already be on out-of-contract rates, which are usually much higher. It's worth sorting as soon as possible." });
    } else if (monthsLeft <= 2) {
      findings.push({ ...finding, tone: 'flag', title: `Your contract ends on ${when}`, body: 'That\'s close. Check your notice period straight away, so you avoid an automatic rollover or out-of-contract rates.' });
    } else if (monthsLeft <= 6) {
      findings.push({ ...finding, tone: 'check', title: `Your contract ends on ${when}`, body: "You're in the ideal window to review. Most suppliers will let you agree your next contract now, which gives time to compare properly." });
    } else {
      findings.push({ ...finding, tone: 'ok', title: `Your contract ends on ${when}`, body: "No rush yet. About six months before the end date is the time to start comparing. Put a reminder in your diary, or we'll track it for you." });
    }
    break;
  }

  // Also highlight the billing period on the VAT (or CCL) finding, so the kWh-a-day maths is traceable.
  if (periodLine && facts.kwhPerDay !== undefined && !facts.kwhPerDayFromAnnual) {
    const vat = findings.find((f) => f.id === 'vat' || f.id === 'ccl');
    vat?.boxes.push(...boxesFor(periodLine.line, periodLine.start, periodLine.end));
  }

  const order: Record<Tone, number> = { flag: 0, check: 1, info: 2, ok: 3 };
  findings.sort((a, b) => order[a.tone] - order[b.tone]);
  return { readable: true, facts, findings };
}
