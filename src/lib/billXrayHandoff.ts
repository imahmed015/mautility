// Hands a Bill X-ray result to the contact form, so a visitor who wants help doesn't have
// to retype what the check found.
//
// Only when the visitor clicks "Send us these notes": a short plain-text summary (usage,
// rates, contract position and tax flags read off the bill; never meter numbers or the bill
// itself) goes into sessionStorage, which stays in
// this browser tab. The contact form reads it once, deletes it, and puts it in the editable
// message box. Nothing reaches us unless the visitor sends the form. Not in the URL, so it
// never lands in server or analytics logs.
import type { BillReport } from './billXray';

const KEY = 'billXrayHandoff';

export interface Handoff {
  /** Pre-ticked services on the contact form, e.g. ['Electricity']. */
  services: string[];
  /** One of the contact form's CONCERN_OPTIONS. */
  concern?: string;
  /** For the contact form's free-text "Contract end date" field, e.g. "March 2027". */
  contractEnd?: string;
  message: string;
}

export function handoffFrom(report: BillReport): Handoff {
  const { facts, findings } = report;
  const services =
    facts.fuel === 'electricity' ? ['Electricity'] : facts.fuel === 'gas' ? ['Gas'] : ['Electricity', 'Gas'];
  const fuel = facts.fuel === 'electricity' || facts.fuel === 'gas' ? `${facts.fuel} ` : 'energy ';
  const worth = findings.filter((f) => f.tone === 'flag' || f.tone === 'check');

  const ids = new Set(worth.map((f) => f.id));
  // An upcoming end date is a renewal; out-of-contract rates and tax charges are about cost.
  const concern = ids.has('contract-end')
    ? 'Contract ending soon'
    : ids.has('deemed') || ids.has('vat') || ids.has('ccl')
      ? 'Reducing costs'
      : undefined;

  return {
    services,
    concern,
    contractEnd: facts.contractEnd?.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    message: messageFrom(report, fuel),
  };
}

const n = (v: number) => v.toLocaleString('en-GB', { maximumFractionDigits: 0 });
const p = (v: number) => `${v.toLocaleString('en-GB', { maximumFractionDigits: 3 })}p`;

/**
 * The enquiry message: what we need to compare prices (usage, current rates, contract
 * position) first, then only the flags worth raising with a supplier. Estimated readings and
 * other housekeeping notes stay on the bill check page; they don't help us quote.
 */
function messageFrom(report: BillReport, fuel: string): string {
  const { facts, findings } = report;
  const out = [`I checked my ${fuel}bill with Bill X-ray. From the bill:`];

  // Annual usage: the bill's own figure if it prints one, otherwise scaled up from this bill
  // (rounded, and labelled as rough, because usage varies by season).
  if (facts.annualKwh) {
    out.push(`- Annual usage: ${n(facts.annualKwh)} kWh (figure on the bill)`);
  } else if (facts.kwhPerDay !== undefined && facts.kwh !== undefined && facts.periodDays) {
    const yearly = Math.round((facts.kwhPerDay * 365) / 100) * 100;
    out.push(`- Annual usage: roughly ${n(yearly)} kWh, scaled up from ${n(facts.kwh)} kWh over ${facts.periodDays} days`);
  }

  if (facts.unitRates.length) {
    const rates = facts.unitRates.map((r) => (r.label ? `${r.label} ${p(r.pence)}` : p(r.pence))).join(', ');
    out.push(`- Unit rate${facts.unitRates.length > 1 ? 's' : ''}: ${rates} per kWh`);
  }
  if (facts.standingChargePence !== undefined) out.push(`- Standing charge: ${p(facts.standingChargePence)} a day`);

  if (facts.outOfContract) {
    out.push('- Contract: out of contract (deemed or variable rates)');
  } else if (facts.contractEnd) {
    out.push(`- Contract ends: ${facts.contractEnd.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}`);
  }

  // Tax flags are the ones worth taking up with the supplier; contract position is above.
  const raise = findings.filter((f) => (f.id === 'vat' || f.id === 'ccl') && (f.tone === 'flag' || f.tone === 'check'));
  if (raise.length) {
    out.push('', 'It also flagged:', ...raise.map((f) => `- ${f.title}`));
  }

  out.push('', raise.length || facts.outOfContract ? "I'd like help sorting this out." : "I'd like a comparison.");
  return out.join('\n');
}

export function saveHandoff(handoff: Handoff) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(handoff));
  } catch {
    // Storage blocked (e.g. some private modes): the form just isn't pre-filled.
  }
}

/** Reads the handoff once and deletes it, so it's never applied twice or left behind. */
export function takeHandoff(): Handoff | undefined {
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    if (!raw) return undefined;
    const h = JSON.parse(raw) as Partial<Handoff>;
    if (!Array.isArray(h.services) || typeof h.message !== 'string') return undefined;
    return {
      services: h.services.filter((s): s is string => typeof s === 'string'),
      concern: typeof h.concern === 'string' ? h.concern : undefined,
      contractEnd: typeof h.contractEnd === 'string' ? h.contractEnd : undefined,
      message: h.message.slice(0, 2000),
    };
  } catch {
    return undefined;
  }
}
