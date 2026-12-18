import { useState } from 'react';
import { CATALOG, type CatalogItem } from '../lib/catalog';
import { detectFileKind, KIND_MIME } from '../lib/filetype';
import { furnitureKind, FURNITURE_KINDS, KIND_LABELS, type FurnitureKind } from '../lib/scene3d';
import { ITEM_EXTRA, newId, UserError, type RoomItem } from '../lib/schema';
import { parseProductText } from '../parsers/product';
import { addFile } from '../store/store';
import { FileButton, notify, NumField, SelectField, TextField } from '../ui/ui';

interface Form { name: string; width: number | null; depth: number | null; height: number | null; kind: string; color: string | null }
const EMPTY: Form = { name: '', width: null, depth: null, height: null, kind: 'auto', color: null };

/** הוספת רהיט או מוצר לחדר: מהקטלוג, מתמונה או דף מוצר, מטקסט שהודבק, או בהזנה ידנית. */
export function AddFurniture({ onAdd }: { onAdd: (item: RoomItem) => void }) {
  const [tab, setTab] = useState<'catalog' | 'product'>('catalog');
  const [form, setForm] = useState<Form>(EMPTY);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [image, setImage] = useState<{ name: string; data: Uint8Array } | null>(null);

  const fromCatalog = (c: CatalogItem) => {
    onAdd({ ...ITEM_EXTRA, id: newId('item'), name: c.name, width: c.width, depth: c.depth, height: c.height ?? null, kind: c.kind });
    notify(`נוסף: ${c.name}. גררו אותו למקום בתוכנית.`);
  };

  const applyParsed = (p: { name: string | null; width: number | null; depth: number | null; height: number | null; notes: string[] }, color: string | null, extra: string[]) => {
    setForm((f) => ({ ...f, name: p.name ?? f.name, width: p.width ?? f.width, depth: p.depth ?? f.depth, height: p.height ?? f.height, color: color ?? f.color }));
    setNotes([...extra, ...p.notes]);
  };

  const readFile = async (name: string, data: Uint8Array) => {
    setBusy(true);
    setNotes([]);
    try {
      const { readProductFile } = await import('../parsers/productBrowser');
      const result = await readProductFile(data);
      setImage(result.isImage ? { name, data } : null);
      const extra: string[] = [];
      if (result.usedOcr) extra.push('הטקסט נקרא מהתמונה. בדקו שהמידות נכונות.');
      if (result.color) extra.push('הצבע של הרהיט נלקח מהתמונה.');
      applyParsed(result, result.color, extra);
    } catch (e) {
      setImage(null);
      setNotes([e instanceof UserError ? e.message : 'לא הצלחנו לקרוא את הקובץ. אפשר להזין את הפרטים ידנית.']);
    } finally {
      setBusy(false);
    }
  };

  const guessed: FurnitureKind = furnitureKind(form.name);
  const canAdd = form.name.trim().length > 0 && (form.width ?? 0) > 0 && (form.depth ?? 0) > 0;
  const addProduct = () => {
    let imageFileId: string | null = null;
    if (image) imageFileId = addFile(image.name, image.data, KIND_MIME[detectFileKind(image.data)]);
    onAdd({ ...ITEM_EXTRA, id: newId('item'), name: form.name.trim(), width: form.width ?? 0, depth: form.depth ?? 0, height: form.height, kind: form.kind === 'auto' ? null : form.kind, color: form.color, imageFileId });
    notify(`נוסף: ${form.name.trim()}. גררו אותו למקום בתוכנית.`);
    setForm(EMPTY);
    setPasted('');
    setNotes([]);
    setImage(null);
  };

  return (
    <div className="card" data-testid="add-furniture">
      <h2>הוספת רהיט או מוצר</h2>
      <div className="row" role="group" aria-label="איך להוסיף">
        <button type="button" className="btn" aria-pressed={tab === 'catalog'} onClick={() => setTab('catalog')}>מהקטלוג</button>
        <button type="button" className="btn" aria-pressed={tab === 'product'} onClick={() => setTab('product')}>מוצר משלכם: תמונה, דף מוצר או מידות</button>
      </div>

      {tab === 'catalog' && (
        <div style={{ marginTop: 12 }}>
          <p className="muted">רהיטים נפוצים במידות מקובלות, רוחב על עומק בסנטימטרים. לחיצה מוסיפה לחדר, ואחר כך אפשר לשנות מידות וצבע.</p>
          {CATALOG.map((group) => (
            <div key={group.title} role="group" aria-label={group.title} style={{ marginBottom: 12 }}>
              <h3>{group.title}</h3>
              <div className="chips">
                {group.items.map((c) => (
                  <button key={c.name} type="button" className="btn" onClick={() => fromCatalog(c)}>
                    {c.name} <span className="muted">{Math.round(c.width * 100)}×{Math.round(c.depth * 100)}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'product' && (
        <div style={{ marginTop: 12 }}>
          <p>העלו צילום מסך או תמונה של המוצר עם המידות, דף מוצר ב-PDF, או הדביקו את התיאור מהאתר. נקרא מהם את השם והמידות, ואתם תבדקו לפני ההוספה.</p>
          <div className="row">
            <FileButton label="העלאת תמונה או דף מוצר" accept="image/*,.heic,.heif,.pdf,.docx,.txt" testId="product-file" onFile={(name, data) => void readFile(name, data)} />
          </div>
          {busy && <p role="status" style={{ marginTop: 10 }}>קוראים את הקובץ...</p>}
          <div className="field" style={{ marginTop: 12 }}>
            <label htmlFor="product-paste">או הדביקו כאן את תיאור המוצר</label>
            <textarea id="product-paste" rows={3} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={'לדוגמה: ספה תלת מושבית, 220x95x85 ס"מ'} />
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <button type="button" className="btn" disabled={!pasted.trim()} onClick={() => applyParsed(parseProductText(pasted), null, [])}>קריאת המידות מהטקסט</button>
          </div>
          {notes.map((m) => <p key={m} className="alert info" style={{ marginTop: 10 }} data-testid="product-note">{m}</p>)}
          <h3 style={{ marginTop: 14 }}>פרטי המוצר</h3>
          <div className="grid">
            <TextField label="שם" value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
            <NumField label="רוחב המוצר" suffix="מטר" value={form.width} onChange={(v) => setForm({ ...form, width: v })} />
            <NumField label="עומק המוצר" suffix="מטר" value={form.depth} onChange={(v) => setForm({ ...form, depth: v })} />
            <NumField label="גובה המוצר" suffix="מטר" value={form.height} onChange={(v) => setForm({ ...form, height: v })} hint="ריק = גובה אופייני" />
            <SelectField
              label="סוג"
              value={form.kind}
              onChange={(v) => setForm({ ...form, kind: v })}
              options={[{ value: 'auto', label: `לפי השם (${KIND_LABELS[guessed]})` }, ...FURNITURE_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] }))]}
            />
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn btn-primary" disabled={!canAdd} onClick={addProduct}>הוספה לחדר</button>
            {image && <span className="muted">התמונה תישמר עם הרהיט.</span>}
          </div>
        </div>
      )}
    </div>
  );
}
