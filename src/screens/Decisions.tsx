import { useEffect, useState } from 'react';
import { formatMoney } from '../lib/calc';
import { detectFileKind, KIND_MIME, validateUpload } from '../lib/filetype';
import { newId, SHOPPING_CATEGORIES, UserError, type Decision } from '../lib/schema';
import { addFile, getFile, removeFile, update, useProject } from '../store/store';
import { confirmDialog, Empty, FileButton, notify, NumField, Page, SelectField, TextField } from '../ui/ui';

const patch = (id: string, change: (d: Decision) => Decision) =>
  update((p) => ({ ...p, decisions: p.decisions.map((d) => (d.id === id ? change(d) : d)) }));

export function FileImage({ fileId, alt }: { fileId: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const data = getFile(fileId);
    if (!data) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    void (async () => {
      const kind = detectFileKind(data);
      const blob = kind === 'heic'
        ? await (await import('../parsers/browserEnv')).toDisplayableImage(data, kind).catch(() => null)
        : new Blob([data as BlobPart], { type: KIND_MIME[kind] });
      if (!blob || cancelled) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [fileId]);
  return url ? <img className="thumb" src={url} alt={alt} /> : <span className="muted">התמונה לא זמינה</span>;
}

/** קישור בטוח: רק http או https. */
export function safeLink(link: string): string | null {
  try {
    const url = new URL(link.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function DecisionCard({ decision, open }: { decision: Decision; open: boolean }) {
  const project = useProject();
  const [voter, setVoter] = useState(project.settings.familyNames[0] ?? '');
  const [freeName, setFreeName] = useState('');
  const voterName = (voter === '__other' || project.settings.familyNames.length === 0 ? freeName : voter).trim();
  const chosen = decision.options.find((o) => o.id === decision.chosenOptionId);

  const vote = (optionId: string) => {
    if (!voterName) {
      notify('כדי להצביע, בחרו או כתבו שם.', 'error');
      return;
    }
    patch(decision.id, (d) => ({ ...d, votes: [...d.votes.filter((v) => v.name !== voterName), { name: voterName, optionId }] }));
  };

  const decide = (optionId: string, addToShopping: boolean) => {
    const option = decision.options.find((o) => o.id === optionId);
    if (!option) return;
    update((p) => {
      let shopping = p.shopping;
      let shoppingItemId = decision.shoppingItemId;
      if (addToShopping) {
        const name = `${decision.title}: ${option.name}`;
        const existing = shoppingItemId ? shopping.find((s) => s.id === shoppingItemId) : undefined;
        if (existing) {
          shopping = shopping.map((s) => (s.id === existing.id ? { ...s, name, price: option.price } : s));
        } else {
          shoppingItemId = newId('shop');
          shopping = [...shopping, { id: shoppingItemId, name, qty: 1, unit: "יח'", roomId: decision.roomId, category: decision.category, price: option.price, done: false, source: 'decision', autoKey: null, edited: false, note: option.link }];
        }
      }
      return { ...p, shopping, decisions: p.decisions.map((d) => (d.id === decision.id ? { ...d, chosenOptionId: optionId, shoppingItemId } : d)) };
    });
    notify(addToShopping ? 'ההחלטה נשמרה והפריט נוסף לרשימת הקניות.' : 'ההחלטה נשמרה.');
  };

  const addImage = (optionId: string, name: string, data: Uint8Array) => {
    try {
      const kind = validateUpload(data);
      if (!['png', 'jpeg', 'webp', 'heic'].includes(kind)) throw new UserError('unsupported', 'אפשר לצרף כאן רק תמונה (JPG, PNG, WEBP או HEIC).');
      const fileId = addFile(name, data, KIND_MIME[kind]);
      patch(decision.id, (d) => ({ ...d, options: d.options.map((o) => (o.id === optionId ? { ...o, imageFileId: fileId } : o)) }));
    } catch (err) {
      notify(err instanceof UserError ? err.message : 'צירוף התמונה נכשל.', 'error');
    }
  };

  return (
    <details className="card" open={open} data-testid="decision-card">
      <summary>
        <span>{decision.title}</span>
        {chosen ? <span className="chip ok">הוחלט: {chosen.name}</span> : <span className="chip planning">עוד לא הוחלט</span>}
      </summary>
      <div className="grid wide">
        <TextField label="על מה מחליטים?" value={decision.title} onChange={(v) => patch(decision.id, (d) => ({ ...d, title: v }))} />
        <SelectField label="חדר" value={decision.roomId ?? ''} onChange={(v) => patch(decision.id, (d) => ({ ...d, roomId: v || null }))} options={[{ value: '', label: 'כללי' }, ...project.rooms.map((r) => ({ value: r.id, label: r.name }))]} />
        <SelectField label="קטגוריה" value={decision.category} onChange={(v) => patch(decision.id, (d) => ({ ...d, category: v }))} options={SHOPPING_CATEGORIES} />
      </div>

      {decision.options.map((option, index) => {
        const votes = decision.votes.filter((v) => v.optionId === option.id);
        const link = safeLink(option.link);
        const n = index + 1;
        return (
          <div key={option.id} className="sub" role="group" aria-label={`אפשרות ${n}`} data-testid="decision-option">
            <div className="row between">
              <h3>אפשרות {n}{decision.chosenOptionId === option.id ? ' (נבחרה)' : ''}</h3>
              <span className="chip info" data-testid="vote-count">{votes.length} קולות{votes.length ? `: ${votes.map((v) => v.name).join(', ')}` : ''}</span>
            </div>
            <div className="grid wide">
              <TextField label={`שם אפשרות ${n}`} value={option.name} onChange={(v) => patch(decision.id, (d) => ({ ...d, options: d.options.map((o) => (o.id === option.id ? { ...o, name: v } : o)) }))} />
              <NumField label={`מחיר אפשרות ${n}`} suffix="₪" value={option.price} onChange={(v) => patch(decision.id, (d) => ({ ...d, options: d.options.map((o) => (o.id === option.id ? { ...o, price: v } : o)) }))} />
              <TextField label={`קישור לאפשרות ${n}`} type="url" value={option.link} onChange={(v) => patch(decision.id, (d) => ({ ...d, options: d.options.map((o) => (o.id === option.id ? { ...o, link: v } : o)) }))} />
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              {option.imageFileId && <FileImage fileId={option.imageFileId} alt={`תמונה של ${option.name || `אפשרות ${n}`}`} />}
              <FileButton label={option.imageFileId ? 'החלפת תמונה' : 'צירוף תמונה'} accept="image/*,.heic" onFile={(name, data) => { if (option.imageFileId) removeFile(option.imageFileId); addImage(option.id, name, data); }} />
              {link && <a className="btn" href={link} target="_blank" rel="noopener noreferrer">פתיחת הקישור</a>}
              <button type="button" className="btn" onClick={() => vote(option.id)}>הצבעה לאפשרות {n}</button>
              <button type="button" className="btn btn-primary" onClick={() => decide(option.id, true)}>בוחרים באפשרות {n} ומוסיפים לקניות</button>
              <button type="button" className="btn" onClick={() => decide(option.id, false)}>בוחרים באפשרות {n} בלי קניות</button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  if (option.imageFileId) removeFile(option.imageFileId);
                  patch(decision.id, (d) => ({ ...d, options: d.options.filter((o) => o.id !== option.id), votes: d.votes.filter((v) => v.optionId !== option.id), chosenOptionId: d.chosenOptionId === option.id ? null : d.chosenOptionId }));
                }}
              >הסרת אפשרות {n}</button>
            </div>
          </div>
        );
      })}

      <div className="sub">
        <div className="row">
          <button
            type="button"
            className="btn"
            disabled={decision.options.length >= 3}
            onClick={() => patch(decision.id, (d) => ({ ...d, options: [...d.options, { id: newId('opt'), name: '', price: null, link: '', imageFileId: null }] }))}
          >הוספת אפשרות</button>
          {decision.options.length >= 3 && <span className="muted">אפשר עד 3 אפשרויות להחלטה.</span>}
        </div>
        <h3 style={{ marginTop: 14 }}>מי מצביע?</h3>
        <div className="grid wide">
          {project.settings.familyNames.length > 0 && (
            <SelectField label="שם המצביע" value={voter} onChange={setVoter} options={[...project.settings.familyNames, { value: '__other', label: 'שם אחר' }]} />
          )}
          {(voter === '__other' || project.settings.familyNames.length === 0) && <TextField label="שם חופשי" value={freeName} onChange={setFreeName} />}
        </div>
        <p className="muted" style={{ marginTop: 8 }}>ההצבעה עוזרת לראות מה כולם חושבים. ההכרעה הסופית היא שלכם. את שמות בני המשפחה מגדירים ב<a href="#/settings">הגדרות</a>.</p>
        {chosen && (
          <p className="alert info">
            בחרתם: <strong style={{ display: 'inline' }}>{chosen.name}</strong>{chosen.price !== null ? `, ${formatMoney(chosen.price)}` : ''}.{' '}
            <button type="button" className="btn" onClick={() => patch(decision.id, (d) => ({ ...d, chosenOptionId: null }))}>ביטול הבחירה</button>
          </p>
        )}
      </div>
      <div className="row end" style={{ marginTop: 12 }}>
        <button
          type="button"
          className="btn btn-danger"
          onClick={async () => {
            if (await confirmDialog({ title: 'מחיקת החלטה', message: `למחוק את ההחלטה "${decision.title}"?`, confirmLabel: 'מחיקה', danger: true })) {
              decision.options.forEach((o) => o.imageFileId && removeFile(o.imageFileId));
              update((p) => ({ ...p, decisions: p.decisions.filter((d) => d.id !== decision.id) }));
            }
          }}
        >מחיקת ההחלטה</button>
      </div>
    </details>
  );
}

export function Decisions() {
  const project = useProject();
  const [title, setTitle] = useState('');
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  const add = () => {
    const id = newId('dec');
    update((p) => ({
      ...p,
      decisions: [...p.decisions, {
        id, title: title.trim(), roomId: null, category: 'אחר', votes: [], chosenOptionId: null, shoppingItemId: null,
        options: [1, 2].map(() => ({ id: newId('opt'), name: '', price: null, link: '', imageFileId: null })),
      }],
    }));
    setLastAdded(id);
    setTitle('');
  };
  return (
    <Page title="החלטות" intro="כשמתלבטים בין כמה אפשרויות: משווים, מצביעים, ומכריעים.">
      <form className="card" onSubmit={(e) => { e.preventDefault(); if (title.trim()) add(); }}>
        <h2>החלטה חדשה</h2>
        <div className="grid wide">
          <TextField label="על מה מחליטים?" value={title} onChange={setTitle} placeholder="למשל: ספה לסלון" />
          <button type="submit" className="btn btn-primary" disabled={!title.trim()}>יצירת החלטה</button>
        </div>
      </form>
      {project.decisions.length === 0 ? <Empty>עדיין אין החלטות.</Empty> : project.decisions.map((d) => <DecisionCard key={d.id} decision={d} open={d.id === lastAdded} />)}
    </Page>
  );
}
