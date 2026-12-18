import { useRef, useState } from 'react';
import { CLASS_LABELS } from '../lib/bundle';
import { clearBundle, startBundle, stopBundle, undoAll, undoRow, useBundleRun, type BundleRow } from '../store/bundleRun';
import { confirmDialog, notify, Page } from '../ui/ui';

const STATUS: Record<BundleRow['status'], { label: string; chip: string }> = {
  waiting: { label: 'ממתין', chip: '' },
  working: { label: 'בבדיקה', chip: 'info' },
  done: { label: 'נוסף', chip: 'ok' },
  skipped: { label: 'דולג', chip: 'warn' },
  failed: { label: 'לא נקרא', chip: 'warn' },
  removed: { label: 'הוסר', chip: '' },
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

function summarize(rows: BundleRow[]): string {
  const done = rows.filter((r) => r.status === 'done');
  const count = (type: BundleRow['type']) => done.filter((r) => r.type === type).length;
  const rooms = done.reduce((sum, r) => sum + r.created.roomIds.length, 0);
  const quotes = done.filter((r) => r.created.quoteId).length;
  const parts = [
    quotes && plural(quotes, 'הצעת מחיר אחת', 'הצעות מחיר'),
    count('plan') && `${plural(count('plan'), 'תוכנית אחת', 'תוכניות')}${rooms ? ` (${plural(rooms, 'חדר אחד', 'חדרים')})` : ''}`,
    count('warranty') && plural(count('warranty'), 'תעודת אחריות אחת', 'תעודות אחריות'),
    count('receipt') && plural(count('receipt'), 'קבלה אחת', 'קבלות'),
    count('contract') && plural(count('contract'), 'חוזה אחד', 'חוזים'),
    count('spec') && plural(count('spec'), 'מפרט אחד', 'מפרטים'),
    (count('other') + count('quote') - quotes) && plural(count('other') + count('quote') - quotes, 'מסמך אחר אחד', 'מסמכים אחרים'),
  ].filter(Boolean);
  const left = rows.filter((r) => r.status === 'skipped' || r.status === 'failed').length;
  const added = parts.length ? `נוספו: ${parts.join(', ')}.` : 'לא נוסף דבר.';
  return left ? `${added} ${plural(left, 'קובץ אחד לא נוסף', 'קבצים לא נוספו')}.` : added;
}

export function Bundle() {
  const run = useBundleRun();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const total = run.rows.length;
  const handled = run.rows.filter((r) => r.status !== 'waiting' && r.status !== 'working').length;
  const current = run.rows.find((r) => r.status === 'working');
  const finished = !run.running && run.rows.length > 0;
  const check = run.rows.filter((r) => r.status === 'done' && (r.unsure || r.notes.length > 0)).length;
  const anyDone = run.rows.some((r) => r.status === 'done');

  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    setReading(true);
    try {
      const files = await Promise.all([...list].map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })));
      startBundle(files);
    } catch {
      notify('קריאת הקבצים נכשלה. נסו לבחור אותם שוב.', 'error');
    } finally {
      setReading(false);
    }
  };

  return (
    <Page title="חבילת מסמכים" intro="העלו בבת אחת את כל הניירת של הבית: הצעות מחיר, תוכניות, קבלות, חוזים ותעודות אחריות. נבדוק מה כל קובץ, ונכניס כל אחד למקום שלו.">
      <div className="card">
        <h2>העלאה</h2>
        <p>אפשר לבחור הרבה קבצים יחד, או קובץ zip אחד שמכיל אותם. הכול נקרא במכשיר שלכם, ושום דבר לא נשלח לאינטרנט.</p>
        <input
          ref={input}
          type="file"
          multiple
          className="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="bundle-files"
          onChange={(e) => {
            const list = e.target.files;
            void pick(list).finally(() => {
              if (input.current) input.current.value = '';
            });
          }}
        />
        <div className="row">
          <button type="button" className="btn btn-primary" disabled={run.running || reading} onClick={() => input.current?.click()}>בחירת קבצים או קובץ zip</button>
          {run.running && <button type="button" className="btn" disabled={run.stopped} onClick={stopBundle}>עצירה</button>}
        </div>
        <p className="muted" style={{ marginTop: 8 }}>עד 80 קבצים בחבילה, כל אחד עד 20MB. מסמכים סרוקים ותמונות נקראים לאט יותר, עד דקה ויותר לקובץ.</p>
        {reading && <p role="status">קוראים את הקבצים...</p>}
      </div>

      {run.rows.length > 0 && (
        <div className="card" data-testid="bundle-progress">
          <h2>{run.running ? 'בודקים את הקבצים' : 'סיכום'}</h2>
          <p role="status" data-testid="bundle-status">
            {run.running
              ? `${run.stopped ? 'עוצרים אחרי הקובץ הנוכחי. ' : ''}קובץ ${Math.min(handled + 1, total)} מתוך ${total}${current ? `: ${current.name}` : ''}. אפשר לעבור למסך אחר, הבדיקה ממשיכה.`
              : <strong data-testid="bundle-summary">{summarize(run.rows)}</strong>}
          </p>
          {run.running && <progress max={Math.max(1, total)} value={handled} aria-label="התקדמות הבדיקה" />}
          {finished && check > 0 && <p className="alert warning">{plural(check, 'בקובץ אחד יש הערה', 'קבצים עם הערות')} שכדאי לבדוק. הם מסומנים ברשימה.</p>}
          {finished && (
            <div className="row">
              {anyDone && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={async () => {
                    if (await confirmDialog({ title: 'ביטול הייבוא', message: 'להסיר מהפרויקט את כל מה שנוסף מהחבילה הזאת?', confirmLabel: 'הסרה', danger: true })) {
                      undoAll();
                      notify('כל מה שנוסף מהחבילה הוסר.');
                    }
                  }}
                >ביטול כל הייבוא</button>
              )}
              <button type="button" className="btn" onClick={clearBundle}>ניקוי הרשימה</button>
            </div>
          )}
        </div>
      )}

      {run.rows.length > 0 && (
        <ul aria-label="הקבצים בחבילה" style={{ listStyle: 'none', padding: 0 }}>
          {run.rows.map((r) => (
            <li key={r.id} className={`line-card ${r.status === 'done' && (r.unsure || r.notes.length) ? 'review' : ''}`} data-testid="bundle-row" data-status={r.status} data-type={r.type ?? ''} data-name={r.name}>
              <p style={{ margin: 0 }}>
                <span className={`chip ${STATUS[r.status].chip}`}>{STATUS[r.status].label}</span>{' '}
                {r.type && r.status === 'done' && <span className="chip">{CLASS_LABELS[r.type]}</span>}{' '}
                <strong dir="auto" style={{ overflowWrap: 'anywhere' }}>{r.name}</strong>
              </p>
              {r.summary && <p style={{ margin: '6px 0 0' }}>{r.summary}</p>}
              {r.status === 'done' && r.notes.map((n) => <p key={n} className="muted" style={{ margin: '4px 0 0' }}>{n}</p>)}
              {r.status === 'done' && (
                <div className="row" style={{ marginTop: 8 }}>
                  {r.link && <a className="btn" href={r.link.href}>{r.link.label}</a>}
                  <button type="button" className="btn" aria-label={`הסרה: מה שנוסף מהקובץ ${r.name}`} onClick={() => undoRow(r.id)}>הסרה</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {run.rows.length === 0 && (
        <div className="card">
          <h2>מה קורה לכל קובץ</h2>
          <ul>
            <li><strong>הצעת מחיר:</strong> נשמרת במסך הצעות המחיר עם השורות והסכומים, והדגלים נבדקים כרגיל.</li>
            <li><strong>תוכנית אדריכלית:</strong> נשמרת במסמכים, וחדרים שהמידות שלהם זוהו בוודאות נוספים לבית.</li>
            <li><strong>תעודת אחריות:</strong> נשמרת במסמכים, והאחריות נרשמת כשנמצאו תקופה ותאריך.</li>
            <li><strong>קבלה, חוזה, מפרט וכל השאר:</strong> נשמרים במסמכים לפי הסוג.</li>
          </ul>
          <p>בסוף מוצג דוח של מה נעשה בכל קובץ. אפשר להסיר קובץ אחד או לבטל את כל הייבוא.</p>
        </div>
      )}
    </Page>
  );
}
