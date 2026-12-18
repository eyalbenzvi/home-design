import { useState } from 'react';
import { daysBetween, formatDateHe, toISODate, warrantyEnd } from '../lib/calc';
import { KIND_MIME, validateUpload } from '../lib/filetype';
import { DOC_TYPES, newId, UserError } from '../lib/schema';
import { addFile, getFile, removeFile, update, useProject } from '../store/store';
import { confirmDialog, download, Empty, Field, FileButton, notify, NumField, Page, SelectField, TextField } from '../ui/ui';
import { BundlePicker } from './BundlePicker';
import { DateField } from './Timeline';

function Library() {
  const project = useProject();
  const [type, setType] = useState<string>('אחר');
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');

  const upload = (name: string, data: Uint8Array) => {
    try {
      const kind = validateUpload(data);
      const fileId = addFile(name, data, KIND_MIME[kind]);
      update((p) => ({ ...p, documents: [...p.documents, { id: newId('doc'), name: name.replace(/\.[^.]+$/, ''), type, fileId, addedAt: new Date().toISOString(), notes: '' }] }));
      notify('המסמך נוסף לספרייה.');
    } catch (err) {
      notify(err instanceof UserError ? err.message : 'הוספת המסמך נכשלה.', 'error');
    }
  };

  const term = search.trim().toLowerCase();
  const shown = project.documents.filter((d) => (!filter || d.type === filter) && (!term || d.name.toLowerCase().includes(term) || d.type.includes(term)));

  return (
    <>
      <div className="card">
        <h2>הרבה מסמכים בבת אחת</h2>
        <p>יש לכם תיקייה או קובץ zip עם כל הניירת? העלו הכול יחד, והמערכת תזהה מה כל קובץ ותכניס אותו למקום שלו.</p>
        <BundlePicker />
      </div>
      <div className="card">
        <h2>הוספת מסמך אחד, עם סוג שאתם בוחרים</h2>
        <div className="grid wide">
          <SelectField label="סוג המסמך" value={type} onChange={setType} options={DOC_TYPES} />
          <FileButton label="בחירת קובץ אחד" className="btn" testId="doc-file" onFile={upload} />
        </div>
        <p className="muted" style={{ marginTop: 8 }}>PDF, Word, Excel או תמונה, עד 20MB. הקובץ נשמר במכשיר ובקובץ הפרויקט, ולא נשלח לשום מקום.</p>
      </div>

      <h2>הספרייה</h2>
      <div className="grid wide" style={{ marginBottom: 12 }}>
        <Field label="חיפוש לפי שם">
          {(id) => <input id={id} type="search" value={search} onChange={(e) => setSearch(e.target.value)} />}
        </Field>
        <SelectField label="סינון לפי סוג" value={filter} onChange={setFilter} options={[{ value: '', label: 'כל הסוגים' }, ...DOC_TYPES]} />
      </div>
      {project.documents.length === 0 ? <Empty>עדיין אין מסמכים.</Empty> : shown.length === 0 ? <Empty>אין מסמכים שמתאימים לחיפוש.</Empty> : (
        <ul className="card" data-testid="documents">
          {shown.map((d) => {
            const meta = project.files.find((f) => f.id === d.fileId);
            const data = d.fileId ? getFile(d.fileId) : undefined;
            return (
              <li key={d.id} className="shop-item" data-testid="document">
                <span className="grow">
                  <TextField label="שם המסמך" value={d.name} onChange={(v) => update((p) => ({ ...p, documents: p.documents.map((x) => (x.id === d.id ? { ...x, name: v } : x)) }))} />
                </span>
                <span className="chip">{d.type}</span>
                <span className="muted">נוסף ב-{formatDateHe(d.addedAt.slice(0, 10))}</span>
                {meta && data ? (
                  <button type="button" className="btn" aria-label={`הורדה: ${d.name}`} onClick={() => download(meta.name, data, meta.mime)}>הורדה</button>
                ) : <span className="chip warn">הקובץ חסר</span>}
                <button
                  type="button"
                  className="btn btn-danger"
                  aria-label={`מחיקה: ${d.name}`}
                  onClick={async () => {
                    if (await confirmDialog({ title: 'מחיקת מסמך', message: `למחוק את "${d.name}"?`, confirmLabel: 'מחיקה', danger: true })) {
                      if (d.fileId) removeFile(d.fileId);
                      update((p) => ({ ...p, documents: p.documents.filter((x) => x.id !== d.id) }));
                    }
                  }}
                >מחיקה</button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function Warranties() {
  const project = useProject();
  const today = toISODate(new Date());
  const [item, setItem] = useState('');
  const [supplier, setSupplier] = useState('');
  const [purchaseDate, setPurchaseDate] = useState<string | null>(today);
  const [months, setMonths] = useState<number | null>(12);
  const [documentId, setDocumentId] = useState('');
  const valid = item.trim() && purchaseDate && months !== null && months >= 0 && Number.isInteger(months);

  return (
    <>
      <h2 style={{ marginTop: 24 }}>אחריות</h2>
      <p className="intro">רשמו אחריות על מוצרים ועבודות. 30 יום לפני סיום האחריות תופיע תזכורת במסך הבית.</p>
      {project.warranties.length > 0 && (
        <ul className="card" data-testid="warranties">
          {project.warranties.map((w) => {
            const end = warrantyEnd(w.purchaseDate, w.months);
            const days = daysBetween(today, end);
            return (
              <li key={w.id} className="shop-item" data-testid="warranty">
                <span className="grow"><strong>{w.item}</strong>{w.supplier ? `, ${w.supplier}` : ''}. באחריות עד {formatDateHe(end)}</span>
                {days < 0 ? <span className="chip">האחריות הסתיימה</span> : days <= 30 ? <span className="chip warn">מסתיימת בעוד {days} ימים</span> : <span className="chip ok">בתוקף</span>}
                <button type="button" className="btn btn-danger" aria-label={`מחיקה: האחריות על ${w.item}`} onClick={() => update((p) => ({ ...p, warranties: p.warranties.filter((x) => x.id !== w.id) }))}>מחיקה</button>
              </li>
            );
          })}
        </ul>
      )}
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          update((p) => ({ ...p, warranties: [...p.warranties, { id: newId('war'), item: item.trim(), supplier: supplier.trim(), purchaseDate: purchaseDate!, months: months!, documentId: documentId || null }] }));
          setItem('');
          setSupplier('');
          notify('האחריות נרשמה.');
        }}
      >
        <h3>רישום אחריות</h3>
        <div className="grid wide">
          <TextField label="על מה האחריות?" value={item} onChange={setItem} placeholder="למשל: מקרר" />
          <TextField label="ספק או יצרן" value={supplier} onChange={setSupplier} />
          <DateField label="תאריך הקנייה" value={purchaseDate} onChange={setPurchaseDate} />
          <NumField label="תקופת האחריות" suffix="חודשים" value={months} onChange={setMonths} />
          <SelectField label="מסמך מצורף" value={documentId} onChange={setDocumentId} options={[{ value: '', label: 'בלי מסמך' }, ...project.documents.map((d) => ({ value: d.id, label: d.name }))]} />
          <button type="submit" className="btn btn-primary" disabled={!valid}>שמירת האחריות</button>
        </div>
      </form>
    </>
  );
}

export function Documents() {
  return (
    <Page title="מסמכים ואחריות" intro="כל הניירת של הבית במקום אחד: קבלות, חוזים, תוכניות ותעודות אחריות.">
      <Library />
      <Warranties />
    </Page>
  );
}
