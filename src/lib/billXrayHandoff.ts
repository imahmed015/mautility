// Hands a Bill X-ray result to the contact form, so a visitor who wants help doesn't have
// to retype what the check found.
//
// Only when the visitor clicks "Send us these notes": a short plain-text summary (finding
// titles, never meter numbers or the bill itself) goes into sessionStorage, which stays in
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

  const lines = worth.length
    ? [`I checked my ${fuel}bill with Bill X-ray and it flagged:`, ...worth.map((f) => `- ${f.title}`)]
    : [`I checked my ${fuel}bill with Bill X-ray and nothing was flagged, but I'd like a comparison.`];

  return {
    services,
    concern,
    contractEnd: facts.contractEnd?.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    message: lines.join('\n'),
  };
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
