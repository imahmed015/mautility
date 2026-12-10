import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { analyseBill, type BillReport, type Finding, type Tone } from '../lib/billXray';
import { extractBoxes, MAX_PAGES } from '../lib/billXrayPdf';
import { handoffFrom, saveHandoff } from '../lib/billXrayHandoff';

// Bill X-ray: the visitor drops in a PDF energy bill and gets it back with notes drawn on it.
//
// Privacy is the point: the file is read with pdf.js in this browser tab (pdf.js and its
// worker are served from this site and loaded with the page, so it works offline once the
// page has loaded) and nothing is uploaded, posted or stored. Leaving or refreshing the page
// forgets the bill. If this ever changes, the privacy policy must change with it.

const MAX_BYTES = 20 * 1024 * 1024;
const RENDER_WIDTH = 1400; // pixels; sharp enough to read when zoomed, light enough for phones
const bookingsUrl = import.meta.env.PUBLIC_BOOKINGS_URL;

type PageImage = { src: string; width: number; height: number };
type State =
  | { status: 'idle' }
  | { status: 'reading'; name: string }
  | { status: 'done'; name: string; report: BillReport; pages: PageImage[] }
  | { status: 'error'; message: string };

const TONE: Record<Tone, { label: string; badge: string; box: string; boxActive: string; card: string }> = {
  flag: {
    label: 'Worth acting on',
    badge: 'bg-red-600 text-white',
    box: 'bg-red-500/10 ring-red-500/50',
    boxActive: 'bg-red-500/25 ring-red-600',
    card: 'ring-red-200 bg-red-50/60',
  },
  check: {
    label: 'Worth checking',
    badge: 'bg-amber text-navy',
    box: 'bg-amber/10 ring-amber/60',
    boxActive: 'bg-amber/30 ring-amber-dark',
    card: 'ring-amber/40 bg-amber/5',
  },
  info: {
    label: 'Good to know',
    badge: 'bg-navy text-white',
    box: 'bg-navy/5 ring-navy/30',
    boxActive: 'bg-navy/15 ring-navy',
    card: 'ring-navy/10 bg-white',
  },
  ok: {
    label: 'Looks right',
    badge: 'bg-green-600 text-white',
    box: 'bg-green-500/10 ring-green-600/40',
    boxActive: 'bg-green-500/25 ring-green-700',
    card: 'ring-green-200 bg-green-50/60',
  },
};

type PdfJs = typeof import('pdfjs-dist');
let pdfjsLoading: Promise<PdfJs> | undefined;

/** pdf.js itself (not the bill) couldn't be loaded, e.g. the visitor went offline too early. */
class ReaderLoadError extends Error {}

/**
 * Loads pdf.js and starts its worker. Called as soon as the page is ready, not when a bill is
 * dropped: the page tells visitors they can turn off their Wi-Fi before choosing a bill, so
 * everything needed to read it must already be downloaded by then. One worker serves every bill.
 */
function loadPdfjs(): Promise<PdfJs> {
  pdfjsLoading ??= import('pdfjs-dist').then(
    (pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerPort ??= new Worker(workerUrl, { type: 'module' });
      return pdfjs;
    },
    (err) => {
      pdfjsLoading = undefined; // let the next attempt try again
      throw new ReaderLoadError(String(err));
    },
  );
  return pdfjsLoading;
}

async function readBill(data: ArrayBuffer): Promise<{ report: BillReport; pages: PageImage[] }> {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(data) });
  try {
    const pdf = await task.promise;
    const { boxes, pages: sizes } = await extractBoxes(pdf);
    const pages: PageImage[] = [];
    for (let n = 1; n <= sizes.length; n++) {
      const page = await pdf.getPage(n);
      const viewport = page.getViewport({ scale: RENDER_WIDTH / sizes[n - 1].width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      // A data: URL rather than a blob: one, because the CSP allows img-src data: only.
      pages.push({ src: canvas.toDataURL('image/jpeg', 0.85), ...sizes[n - 1] });
    }
    return { report: analyseBill(boxes), pages };
  } finally {
    // Frees the parsed document in the page and the worker, so no copy of the bill lingers.
    await task.destroy();
  }
}

export default function BillXray() {
  const [state, setState] = useState<State>({ status: 'idle' });
  const [active, setActive] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  const run = useCallback(async (name: string, getData: () => Promise<ArrayBuffer>) => {
    setState({ status: 'reading', name });
    setActive(null);
    try {
      const data = await getData();
      const { report, pages } = await readBill(data);
      setState({ status: 'done', name, report, pages });
    } catch (err) {
      // Logged (in this browser only) so a failure can be diagnosed from the console.
      console.error('Bill X-ray:', err);
      const name = err instanceof Error ? err.name : '';
      const message = err instanceof Error ? err.message : '';
      setState({
        status: 'error',
        message:
          err instanceof ReaderLoadError || /worker/i.test(message)
            ? "The bill reader didn't finish loading, so your bill wasn't read. Check you're online, refresh the page and try again. Once the page has loaded, you can go offline."
            : name === 'PasswordException'
              ? "This PDF is password-protected, so we can't read it. Save an unprotected copy from your supplier's website and try that."
              : "We couldn't open that file as a PDF bill. Try downloading the bill again from your supplier's online account.",
      });
    }
  }, []);

  useEffect(() => {
    loadPdfjs().catch(() => {}); // a failure here is reported if and when a bill is dropped
  }, []);

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      setState({ status: 'error', message: 'Bill X-ray reads PDF bills for now. Most suppliers let you download one from your online account.' });
      return;
    }
    if (file.size > MAX_BYTES) {
      setState({ status: 'error', message: "That file is over 20 MB, which is much bigger than a normal bill. Check it's the right file." });
      return;
    }
    run(file.name, () => file.arrayBuffer());
  };

  const trySample = () =>
    run('Sample bill', async () => {
      const res = await fetch('/sample-bill.pdf');
      if (!res.ok) throw new Error('sample missing');
      return res.arrayBuffer();
    });

  const reset = () => {
    setState({ status: 'idle' });
    setActive(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  useEffect(() => {
    if (state.status === 'done') resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [state.status]);

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    handleFile(e.dataTransfer.files[0]);
  };

  return (
    <div>
      <div role="status" aria-live="polite" className="sr-only">
        {state.status === 'reading' && 'Reading your bill on this device.'}
        {state.status === 'done' && `Finished. ${state.report.findings.length} notes on your bill.`}
        {state.status === 'error' && state.message}
      </div>

      {(state.status === 'idle' || state.status === 'error') && (
        <div className="card">
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-14 text-center transition-colors ${
              dragging ? 'border-amber bg-amber/10' : 'border-navy/20 bg-surface hover:border-amber hover:bg-amber/5'
            }`}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-10 w-10 text-amber-dark" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
              <path d="M14 3v5h5M9 13h6M9 17h4" />
            </svg>
            <span className="mt-4 text-lg font-bold text-navy">Drop your energy bill here</span>
            <span className="mt-1 text-sm text-ink-light">or click to choose a PDF</span>
            <input
              ref={inputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="sr-only"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
          </label>

          {state.status === 'error' && (
            <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-800 ring-1 ring-red-200">{state.message}</p>
          )}

          <div className="mt-6 flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
            <ul className="space-y-1.5 text-sm text-ink-light">
              <li>
                <strong className="text-navy">Your bill never leaves this device.</strong> It's read in your browser and nothing is uploaded.
              </li>
              <li>Don't take our word for it: load this page, turn off your Wi-Fi, then drop your bill in.</li>
            </ul>
            <button type="button" onClick={trySample} className="btn-secondary shrink-0 px-5 py-2.5 text-sm">
              Try a sample bill
            </button>
          </div>
        </div>
      )}

      {state.status === 'reading' && (
        <div className="card flex items-center gap-4">
          <span className="h-6 w-6 animate-spin rounded-full border-[3px] border-navy/15 border-t-amber" aria-hidden="true" />
          <p className="text-sm text-ink">
            Reading <strong className="text-navy">{state.name}</strong> on this device…
          </p>
        </div>
      )}

      {state.status === 'done' && (
        <div ref={resultsRef} className="scroll-mt-24">
          {state.report.readable ? (
            <Results report={state.report} pages={state.pages} active={active} setActive={setActive} />
          ) : (
            <Unreadable />
          )}
          <NextSteps report={state.report} onReset={reset} />
        </div>
      )}
    </div>
  );
}

/**
 * One numbered marker per finding on a page, beside its first box. Markers on neighbouring
 * lines would overlap (on a phone a marker is taller than ~35pt of bill), so when they clash
 * the next one goes at the right-hand end of its line instead, and any further one steps left.
 */
function markersFor(findings: Finding[], page: number) {
  const markers = findings
    .flatMap((f, i) => {
      const b = f.boxes.find((box) => box.page === page);
      return b ? [{ f, i, left: b.x, right: b.x + b.w, y: b.y + b.h / 2, stack: 0 }] : [];
    })
    .sort((a, b) => a.y - b.y);
  markers.forEach((m, k) => {
    const near = markers.slice(0, k).filter((o) => Math.abs(o.y - m.y) < 36 && Math.abs(o.left - m.left) < 60);
    const taken = new Set(near.map((o) => o.stack));
    while (taken.has(m.stack)) m.stack++;
  });
  return markers.map((m) => ({
    ...m,
    x: m.stack === 1 ? m.right : m.left,
    // stack 0: just left of the line; 1: just right of it; 2+: further left.
    shift: m.stack === 1 ? '0.25rem' : `calc(-100% - 0.25rem - ${Math.max(0, m.stack - 1) * 1.4}rem)`,
  }));
}

function Results({
  report,
  pages,
  active,
  setActive,
}: {
  report: BillReport;
  pages: PageImage[];
  active: string | null;
  setActive: (id: string | null) => void;
}) {
  const { findings } = report;
  const select = (id: string) => {
    setActive(id);
    document.getElementById(`finding-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start">
      <div className="space-y-4 lg:sticky lg:top-24">
        {pages.map((page, p) => (
          <div key={p} className="relative overflow-hidden rounded-xl bg-white shadow-card ring-1 ring-navy/10">
            <img src={page.src} alt={`Page ${p + 1} of your bill`} className="block w-full" />
            {findings.map((f) =>
              f.boxes
                .filter((b) => b.page === p)
                .map((b, j) => {
                  const pad = 2;
                  const isActive = active === f.id;
                  return (
                    <div
                      key={`${f.id}-${j}`}
                      aria-hidden="true"
                      className={`pointer-events-none absolute rounded ring-2 transition ${isActive ? TONE[f.tone].boxActive : TONE[f.tone].box} ${
                        active !== null && !isActive ? 'opacity-30' : ''
                      }`}
                      style={{
                        left: `${((b.x - pad) / page.width) * 100}%`,
                        top: `${((b.y - pad) / page.height) * 100}%`,
                        width: `${((b.w + pad * 2) / page.width) * 100}%`,
                        height: `${((b.h + pad * 2) / page.height) * 100}%`,
                      }}
                    />
                  );
                }),
            )}
            {markersFor(findings, p).map(({ f, i, x, y, shift }) => (
              <button
                key={f.id}
                type="button"
                onClick={() => select(f.id)}
                onMouseEnter={() => setActive(f.id)}
                aria-label={`Note ${i + 1}: ${f.title}`}
                className={`absolute z-10 flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold shadow ring-2 ring-white transition ${TONE[f.tone].badge} ${
                  active !== null && active !== f.id ? 'opacity-40' : ''
                }`}
                style={{
                  left: `${(x / page.width) * 100}%`,
                  top: `${(y / page.height) * 100}%`,
                  transform: `translate(${shift}, -50%)`,
                }}
              >
                {i + 1}
              </button>
            ))}
          </div>
        ))}
        {pages.length === MAX_PAGES && (
          <p className="text-xs text-ink-light">We read the first {MAX_PAGES} pages, which is where bills put the charges.</p>
        )}
      </div>

      <div>
        <h2 className="text-2xl font-extrabold text-navy">
          {findings.some((f) => f.tone === 'flag')
            ? `We found ${findings.filter((f) => f.tone === 'flag').length === 1 ? 'one thing' : `${findings.filter((f) => f.tone === 'flag').length} things`} worth acting on`
            : findings.length
              ? 'Nothing alarming, but here’s what your bill says'
              : 'We couldn’t find much to comment on'}
        </h2>
        <p className="mt-2 text-sm text-ink-light">Hover or tap a note to see where it is on your bill.</p>

        <ol className="mt-6 space-y-3" onMouseLeave={() => setActive(null)}>
          {findings.map((f, i) => (
            <li
              key={f.id}
              id={`finding-${f.id}`}
              tabIndex={0}
              onMouseEnter={() => setActive(f.id)}
              onFocus={() => setActive(f.id)}
              onClick={() => setActive(f.id)}
              className={`scroll-mt-24 cursor-default rounded-xl p-4 ring-1 transition ${TONE[f.tone].card} ${
                active === f.id ? 'shadow-card-hover ring-2' : ''
              }`}
            >
              <div className="flex items-start gap-3">
                <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${TONE[f.tone].badge}`}>
                  {i + 1}
                </span>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wide text-ink-light">{TONE[f.tone].label}</p>
                  <h3 className="mt-0.5 text-base font-bold text-navy">{f.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-ink">{f.body}</p>
                  {f.link &&
                    (f.link.href.startsWith('/contact/') ? (
                      // Same as "Send us these notes": carries the check's notes to the form.
                      <a
                        href={contactHref(report)}
                        onClick={() => saveHandoff(handoffFrom(report))}
                        className="mt-2 inline-block text-sm font-semibold text-amber-ink underline hover:text-navy"
                      >
                        {f.link.label}
                      </a>
                    ) : (
                      <a href={f.link.href} className="mt-2 inline-block text-sm font-semibold text-amber-ink underline hover:text-navy">
                        {f.link.label}
                      </a>
                    ))}
                </div>
              </div>
            </li>
          ))}
        </ol>

        <Facts report={report} />
      </div>
    </div>
  );
}

function Facts({ report }: { report: BillReport }) {
  const { facts } = report;
  const missing = <span className="text-ink-light">Not found</span>;
  const n = (v: number, dp = 0) => v.toLocaleString('en-GB', { maximumFractionDigits: dp });
  const rows: [string, ReactNode][] = [
    ['Fuel', facts.fuel === 'unknown' ? missing : facts.fuel === 'both' ? 'Electricity and gas' : facts.fuel[0].toUpperCase() + facts.fuel.slice(1)],
    ['Days billed', facts.periodDays ?? missing],
    ['Usage this bill', facts.kwh !== undefined ? `${n(facts.kwh)} kWh` : missing],
    ['Average a day', facts.kwhPerDay !== undefined ? `${n(facts.kwhPerDay, 1)} kWh${facts.kwhPerDayFromAnnual ? ' (from annual figure)' : ''}` : missing],
    ['VAT', facts.vatRates.length ? facts.vatRates.map((r) => `${r}%`).join(' and ') : missing],
    ['Climate Change Levy', facts.ccl === 'charged' ? 'Charged' : facts.ccl === 'exempt' ? 'Exempt' : missing],
    ['Readings', facts.estimatedReads ? 'Some estimated' : 'No estimates spotted'],
    [
      'Contract end',
      facts.contractEnd
        ? facts.contractEnd.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
        : facts.outOfContract
          ? 'Out of contract'
          : missing,
    ],
  ];
  return (
    <details className="mt-6 rounded-xl bg-white p-4 ring-1 ring-navy/10">
      <summary className="cursor-pointer text-sm font-semibold text-navy">What we read from your bill</summary>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-ink-light">{k}</dt>
            <dd className="font-medium text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-ink-light">Read automatically, so it can get things wrong. Check anything important against the bill itself.</p>
    </details>
  );
}

function Unreadable() {
  return (
    <div className="card">
      <h2 className="text-2xl font-extrabold text-navy">We couldn't read the text on this bill</h2>
      <p className="mt-2 text-sm leading-relaxed text-ink-light">
        It's probably a scan or a photo saved as a PDF. A PDF downloaded from your supplier's online account usually works. Or check these by eye:
      </p>
      <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink">
        <li>
          <strong className="text-navy">VAT rate.</strong> If you use under 33 kWh of electricity (or 145 kWh of gas) a day, you'd normally pay 5% VAT, not 20%.
        </li>
        <li>
          <strong className="text-navy">Climate Change Levy.</strong> Small users and charities are normally exempt.
        </li>
        <li>
          <strong className="text-navy">“Deemed” or “out of contract”.</strong> These rates are usually much higher than a fixed contract.
        </li>
        <li>
          <strong className="text-navy">Estimated readings</strong>, often marked “E”. Send a real reading so the bill is corrected.
        </li>
        <li>
          <strong className="text-navy">Contract end date.</strong> Start comparing about six months before it.
        </li>
      </ul>
    </div>
  );
}

/** Contact form link that carries the check's notes over (see lib/billXrayHandoff.ts). */
function contactHref(report: BillReport) {
  return `/contact/?service=${handoffFrom(report).services.join(',')}&from=bill-check`;
}

// The follow-up offer depends on what the check found: help with specific problems when
// something was flagged, a no-pressure comparison when nothing was, and a person to read it
// with them when the bill couldn't be read at all.
function NextSteps({ report, onReset }: { report: BillReport; onReset: () => void }) {
  const worth = report.findings.filter((f) => f.tone === 'flag' || f.tone === 'check').length;
  const sendNotes = () => saveHandoff(handoffFrom(report));
  const variant = !report.readable ? 'unreadable' : worth ? 'flagged' : 'clear';

  const copy = {
    flagged: {
      heading: worth === 1 ? 'Want us to sort this out?' : 'Want us to sort these out?',
      body: "Send us these notes and we'll look into them for you: we'll check them with your supplier and, if a new contract makes sense, compare a wide panel of suppliers. It's free and there's no obligation.",
      primary: 'Send us these notes',
    },
    clear: {
      heading: 'Your bill looks in order',
      body: "Nothing here needs urgent action. What this check can't tell you is whether your rates are competitive. We can compare them against a wide panel of suppliers, free and with no obligation.",
      primary: 'Ask us to compare',
    },
    unreadable: {
      heading: "We'll read it with you",
      body: "In a free consultation we'll go through your bill line by line, check your contract and compare a wide panel of suppliers. Have the bill to hand.",
      primary: 'Send us an enquiry',
    },
  }[variant];

  return (
    <div className="mt-10 rounded-2xl bg-navy p-6 text-white sm:p-8">
      <h2 className="text-2xl font-extrabold text-white">{copy.heading}</h2>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-white/75">{copy.body}</p>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <a href={contactHref(report)} onClick={variant === 'unreadable' ? undefined : sendNotes} className="btn-primary">
          {copy.primary}
        </a>
        {bookingsUrl && (
          <a href={bookingsUrl} target="_blank" rel="noopener noreferrer" className="btn-outline-light">
            Book a call instead
          </a>
        )}
        <button type="button" onClick={onReset} className="ml-1 text-sm font-semibold text-white/80 underline hover:text-white">
          Check another bill
        </button>
      </div>
      <p className="mt-4 text-xs text-white/60">
        Your bill hasn't been sent to us.
        {variant !== 'unreadable' && " If you choose to send your notes, you'll see exactly what's included and can edit it before anything is sent."}
      </p>
    </div>
  );
}
