import { useMemo, useState } from 'react';
import { formatDateHe, formatMoney, linesSum, quoteTotalInclVat, toISODate } from '../lib/calc';
import { KIND_MIME } from '../lib/filetype';
import { evaluateRules, type Alert, type Rule } from '../lib/rules';
import { newId, UserError, type Project, type Quote, type QuoteLine } from '../lib/schema';
import type { ParsedQuote } from '../parsers/text';
import { addFile, getFile, removeFile, update, useApp, useProject } from '../store/store';
import { Check, confirmDialog, download, Empty, FileButton, go, notify, NumField, Page, SelectField, TextField } from '../ui/ui';
import { DateField } from './Timeline';

const VAT_LABELS = { included: 'המחירים כוללים מע"מ', excluded: 'המחירים לא כוללים מע"מ', unknown: 'לא מצוין' } as const;

interface Draft {
  quote: Quote;
  file: { name: string; data: Uint8Array; mime: string } | null;
  messages: string[];
  isNew: boolean;
}
let pendingDraft: Draft | null = null;

function emptyQuote(): Quote {
  return {
    id: newId('quote'), supplier: '', date: null, validUntil: null, vatMode: 'unknown', lines: [], subtotal: null, discount: null, vatAmount: null, total: null,
    terms: { installation: false, delivery: false, warranty: false }, fileId: null, notes: '', source: 'manual', createdAt: new Date().toISOString(),
  };
}

export function fromParsed(parsed: ParsedQuote): Quote {
  return {
    ...emptyQuote(),
    supplier: parsed.supplier, date: parsed.date, validUntil: parsed.validUntil, vatMode: parsed.vatMode,
    lines: parsed.lines.map((l) => ({ id: newId('line'), ...l })),
    subtotal: parsed.subtotal, discount: parsed.discount, vatAmount: parsed.vatAmount, total: parsed.total, terms: { ...parsed.terms }, source: 'file',
  };
}

/** ההתראות שנוגעות להצעה אחת, מחושבות כאילו היא היחידה בפרויקט. */
function quoteFlags(project: Project, rules: Rule[], quote: Quote): Alert[] {
  const only: Project = { ...project, quotes: [quote], tasks: [], decisions: [], shopping: [], rooms: [], warranties: [], profile: { ...project.profile, moveInDate: null } };
  return evaluateRules(only, rules, toISODate(new Date()));
}

function Flags({ alerts }: { alerts: Alert[] }) {
  if (alerts.length === 0) return <p className="alert info" data-testid="quote-flags">לא נמצאו בעיות בהצעה.</p>;
  return (
    <ul aria-label="דגלים בהצעה" data-testid="quote-flags">
      {alerts.map((a) => (
        <li key={a.id} className={`alert ${a.severity}`}><strong>{a.title}</strong>{a.message}</li>
      ))}
    </ul>
  );
}

function Editor({ initial }: { initial: Draft }) {
  const project = useProject();
  const rules = useApp((s) => s.rules);
  const [quote, setQuote] = useState(initial.quote);
  const set = (patch: Partial<Quote>) => setQuote((q) => ({ ...q, ...patch }));
  const setLine = (id: string, patch: Partial<QuoteLine>) =>
    setQuote((q) => ({ ...q, lines: q.lines.map((l) => (l.id === id ? { ...l, ...patch, needsReview: false, confidence: 1 } : l)) }));
  const flags = useMemo(() => quoteFlags(project, rules, quote), [project, rules, quote]);
  const review = quote.lines.filter((l) => l.needsReview).length;

  const save = () => {
    let fileId = quote.fileId;
    if (initial.file && !fileId) fileId = addFile(initial.file.name, initial.file.data, initial.file.mime);
    const saved = { ...quote, fileId };
    update((p) => ({ ...p, quotes: p.quotes.some((q) => q.id === saved.id) ? p.quotes.map((q) => (q.id === saved.id ? saved : q)) : [...p.quotes, saved] }));
    pendingDraft = null;
    notify('ההצעה נשמרה.');
    go('quotes');
  };

  return (
    <Page title={initial.isNew ? 'בדיקת ההצעה' : 'עריכת הצעה'} intro="בדקו שהפרטים נכונים ותקנו מה שצריך. שום דבר לא נשמר עד שלוחצים על שמירה.">
      {initial.messages.map((m) => <p key={m} className="alert info">{m}</p>)}
      {review > 0 && <p className="alert warning" role="status">{review} שורות מסומנות לבדיקה ידנית. עברו עליהן ותקנו אם צריך.</p>}

      <div className="card">
        <h2>פרטי ההצעה</h2>
        <div className="grid wide">
          <TextField label="שם הספק" value={quote.supplier} onChange={(v) => set({ supplier: v })} />
          <DateField label="תאריך ההצעה" value={quote.date} onChange={(v) => set({ date: v })} />
          <DateField label="בתוקף עד" value={quote.validUntil} onChange={(v) => set({ validUntil: v })} />
          <SelectField label='מע"מ' value={quote.vatMode} onChange={(v) => set({ vatMode: v as Quote['vatMode'] })} options={Object.entries(VAT_LABELS).map(([value, label]) => ({ value, label }))} />
        </div>
      </div>

      <div className="card">
        <h2>שורות ההצעה</h2>
        {quote.lines.length === 0 && <p className="muted">אין שורות. הוסיפו שורה ידנית.</p>}
        {quote.lines.map((line, i) => (
          <div key={line.id} className={`line-card ${line.needsReview ? 'review' : ''}`} role="group" aria-label={`שורה ${i + 1}`} data-testid="quote-line">
            {line.needsReview && <p><span className="chip warn">לבדיקה ידנית</span> הזיהוי כאן לא ודאי, או שהחשבון לא מסתדר.</p>}
            <div className="line-grid">
              <TextField className="desc" label={`תיאור שורה ${i + 1}`} value={line.description} onChange={(v) => setLine(line.id, { description: v })} />
              <NumField label={`כמות שורה ${i + 1}`} value={line.qty} onChange={(v) => setLine(line.id, { qty: v })} />
              <NumField label={`מחיר יחידה שורה ${i + 1}`} value={line.unitPrice} onChange={(v) => setLine(line.id, { unitPrice: v })} />
              <NumField label={`סה"כ שורה ${i + 1}`} value={line.total} onChange={(v) => setLine(line.id, { total: v })} />
              <button type="button" className="btn btn-danger" aria-label={`מחיקה: שורה ${i + 1}`} onClick={() => setQuote((q) => ({ ...q, lines: q.lines.filter((l) => l.id !== line.id) }))}>מחיקה</button>
            </div>
          </div>
        ))}
        <div className="row between">
          <button type="button" className="btn" onClick={() => setQuote((q) => ({ ...q, lines: [...q.lines, { id: newId('line'), description: '', qty: 1, unitPrice: null, total: null, confidence: 1, needsReview: false }] }))}>הוספת שורה</button>
          <span>סכום השורות: <strong>{formatMoney(linesSum(quote)) || '0 ₪'}</strong></span>
        </div>
      </div>

      <div className="card">
        <h2>סיכומים ותנאים</h2>
        <div className="grid wide">
          <NumField label='סיכום ביניים (לפני מע"מ)' value={quote.subtotal} onChange={(v) => set({ subtotal: v })} />
          <NumField label="הנחה כללית" value={quote.discount} onChange={(v) => set({ discount: v })} />
          <NumField label='סכום המע"מ' value={quote.vatAmount} onChange={(v) => set({ vatAmount: v })} />
          <NumField label='סה"כ לתשלום' value={quote.total} onChange={(v) => set({ total: v })} />
        </div>
        <h3 style={{ marginTop: 14 }}>מה ההצעה כוללת?</h3>
        <Check label="התקנה" checked={quote.terms.installation} onChange={(v) => set({ terms: { ...quote.terms, installation: v } })} />
        <Check label="משלוח או הובלה" checked={quote.terms.delivery} onChange={(v) => set({ terms: { ...quote.terms, delivery: v } })} />
        <Check label="אחריות" checked={quote.terms.warranty} onChange={(v) => set({ terms: { ...quote.terms, warranty: v } })} />
        <TextField label="הערות" value={quote.notes} onChange={(v) => set({ notes: v })} />
      </div>

      <h2>דגלים</h2>
      <Flags alerts={flags} />

      <div className="row end">
        <button type="button" className="btn" onClick={() => { pendingDraft = null; go('quotes'); }}>ביטול</button>
        <button type="button" className="btn btn-primary" onClick={save}>שמירת ההצעה</button>
      </div>
    </Page>
  );
}

function Compare({ ids }: { ids: string[] }) {
  const project = useProject();
  const rules = useApp((s) => s.rules);
  const quotes = project.quotes.filter((q) => ids.includes(q.id)).slice(0, 4);
  if (quotes.length < 2) {
    return <Page title="השוואת הצעות"><Empty>בחרו לפחות שתי הצעות להשוואה. <a href="#/quotes">חזרה לרשימה</a></Empty></Page>;
  }
  const totals = quotes.map((q) => quoteTotalInclVat(q, project.settings.vatRate));
  const known = totals.filter((t): t is number => t !== null);
  const cheapest = known.length ? Math.min(...known) : null;
  const yesNo = (v: boolean) => (v ? 'כן' : 'לא מצוין');
  const rows: { label: string; cells: (string | number)[] }[] = [
    { label: 'סה"כ כולל מע"מ', cells: totals.map((t) => (t === null ? 'חסר' : `${formatMoney(t)}${t === cheapest && known.length > 1 ? ' (הזול ביותר)' : ''}`)) },
    { label: 'מע"מ', cells: quotes.map((q) => VAT_LABELS[q.vatMode]) },
    { label: 'תאריך', cells: quotes.map((q) => formatDateHe(q.date) || 'חסר') },
    { label: 'בתוקף עד', cells: quotes.map((q) => formatDateHe(q.validUntil) || 'חסר') },
    { label: 'מספר שורות', cells: quotes.map((q) => q.lines.length) },
    { label: 'התקנה', cells: quotes.map((q) => yesNo(q.terms.installation)) },
    { label: 'משלוח', cells: quotes.map((q) => yesNo(q.terms.delivery)) },
    { label: 'אחריות', cells: quotes.map((q) => yesNo(q.terms.warranty)) },
    { label: 'דגלים', cells: quotes.map((q) => quoteFlags(project, rules, q).map((a) => a.title).join(', ') || 'אין') },
  ];
  return (
    <Page title="השוואת הצעות" intro='כל הסכומים מוצגים כולל מע"מ, כדי שההשוואה תהיה הוגנת. המחיר הוא לא הדבר היחיד: בדקו גם מה כלול.' actions={<a className="btn" href="#/quotes">חזרה לרשימה</a>}>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="טבלת השוואה">
        <table data-testid="compare-table">
          <thead>
            <tr><th scope="col">נושא</th>{quotes.map((q) => <th key={q.id} scope="col">{q.supplier || 'ספק ללא שם'}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}><th scope="row">{r.label}</th>{r.cells.map((c, i) => <td key={quotes[i].id}>{c}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </Page>
  );
}

function List() {
  const project = useProject();
  const rules = useApp((s) => s.rules);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string[]>([]);

  const analyze = async (name: string, data: Uint8Array) => {
    setBusy(true);
    setError('');
    try {
      const [{ analyzeQuoteFile }, { browserEnv }] = await Promise.all([import('../parsers/extract'), import('../parsers/browserEnv')]);
      const result = await analyzeQuoteFile(data, browserEnv);
      pendingDraft = { quote: fromParsed(result.quote), file: { name, data, mime: KIND_MIME[result.kind] }, messages: result.warnings, isNew: true };
      go('quotes/new');
    } catch (err) {
      // כשל בניתוח לא חוסם: מציגים את הסיבה ומאפשרים הזנה ידנית
      setError(err instanceof UserError ? err.message : 'הניתוח נכשל. אפשר להזין את ההצעה ידנית.');
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string, on: boolean) => {
    if (on && selected.length >= 4) {
      notify('אפשר להשוות עד ארבע הצעות.', 'error');
      return;
    }
    setSelected(on ? [...selected, id] : selected.filter((x) => x !== id));
  };

  return (
    <Page title="הצעות מחיר" intro="העלו הצעה שקיבלתם, בדקו שהפרטים זוהו נכון, והשוו בין ספקים. הניתוח נעשה כולו במכשיר שלכם.">
      <div className="card">
        <h2>הצעה חדשה</h2>
        <div className="row">
          <FileButton label="העלאת קובץ הצעה" className="btn btn-primary" accept=".pdf,.docx,.xlsx,.xls,.csv,.txt,image/*,.heic,.heif" testId="quote-file" onFile={(name, data) => void analyze(name, data)} />
          <button type="button" className="btn" onClick={() => { pendingDraft = { quote: emptyQuote(), file: null, messages: [], isNew: true }; go('quotes/new'); }}>הזנה ידנית</button>
        </div>
        <p className="muted" style={{ marginTop: 8 }}>אפשר PDF, Word, Excel, CSV או תמונה (גם HEIC), עד 20MB. קובצי DWG לא נתמכים.</p>
        {busy && <p role="status"><strong>מנתח את הקובץ. במסמך סרוק זה יכול לקחת עד חצי דקה...</strong></p>}
        {error && (
          <div className="alert warning" role="alert" data-testid="quote-error">
            <strong>לא הצלחנו לנתח את הקובץ</strong>{error}
          </div>
        )}
      </div>

      {project.quotes.length === 0 ? <Empty>עדיין אין הצעות מחיר.</Empty> : (
        <>
          <ul>
            {project.quotes.map((q) => {
              const flags = quoteFlags(project, rules, q);
              const total = quoteTotalInclVat(q, project.settings.vatRate);
              const name = q.supplier || 'ספק ללא שם';
              return (
                <li key={q.id} className="card" data-testid="quote-card">
                  <div className="row between">
                    <h2 style={{ margin: 0 }}>{name}</h2>
                    <strong>{total !== null ? `${formatMoney(total)} כולל מע"מ` : 'אין סכום'}</strong>
                  </div>
                  <p className="muted">{q.date ? `מתאריך ${formatDateHe(q.date)}` : 'בלי תאריך'}{q.validUntil ? `, בתוקף עד ${formatDateHe(q.validUntil)}` : ''}, {q.lines.length} שורות</p>
                  <div className="chips" style={{ marginBottom: 10 }}>
                    {flags.length === 0 ? <span className="chip ok">בלי דגלים</span> : flags.map((f) => <span key={f.id} className={`chip ${f.severity === 'warning' ? 'warn' : 'info'}`}>{f.title}</span>)}
                  </div>
                  <div className="row">
                    <Check label={`להשוואה: ${name}`} checked={selected.includes(q.id)} onChange={(v) => toggle(q.id, v)} />
                    <a className="btn" href={`#/quotes/${q.id}`} aria-label={`פתיחה ועריכה: ${name}`}>פתיחה ועריכה</a>
                    {q.fileId && getFile(q.fileId) && (
                      <button type="button" className="btn" onClick={() => { const meta = project.files.find((f) => f.id === q.fileId); const data = getFile(q.fileId!); if (meta && data) download(meta.name, data, meta.mime); }}>הורדת הקובץ המקורי</button>
                    )}
                    <button
                      type="button"
                      className="btn btn-danger"
                      aria-label={`מחיקה: ההצעה של ${name}`}
                      onClick={async () => {
                        if (await confirmDialog({ title: 'מחיקת הצעה', message: `למחוק את ההצעה של ${name}?`, confirmLabel: 'מחיקה', danger: true })) {
                          if (q.fileId) removeFile(q.fileId);
                          update((p) => ({ ...p, quotes: p.quotes.filter((x) => x.id !== q.id) }));
                          setSelected(selected.filter((x) => x !== q.id));
                        }
                      }}
                    >מחיקה</button>
                  </div>
                </li>
              );
            })}
          </ul>
          <button type="button" className="btn btn-primary" disabled={selected.length < 2} onClick={() => go(`quotes/compare/${selected.join(',')}`)}>
            השוואת ההצעות שסומנו ({selected.length} מתוך 4)
          </button>
        </>
      )}
    </Page>
  );
}

export function Quotes({ sub }: { sub: string[] }) {
  const project = useProject();
  if (sub[0] === 'compare') return <Compare ids={(sub[1] ?? '').split(',')} />;
  if (sub[0] === 'new') {
    if (!pendingDraft) pendingDraft = { quote: emptyQuote(), file: null, messages: [], isNew: true };
    return <Editor key={pendingDraft.quote.id} initial={pendingDraft} />;
  }
  if (sub[0]) {
    const quote = project.quotes.find((q) => q.id === sub[0]);
    if (!quote) return <Page title="הצעות מחיר"><Empty>ההצעה לא נמצאה. <a href="#/quotes">חזרה לרשימה</a></Empty></Page>;
    return <Editor key={quote.id} initial={{ quote, file: null, messages: [], isNew: false }} />;
  }
  return <List />;
}
