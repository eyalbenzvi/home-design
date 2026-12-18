import { useState } from 'react';
import { formatMoney, formatNum, round } from '../lib/calc';
import { newId, SHOPPING_CATEGORIES, type ShoppingItem } from '../lib/schema';
import { groupShopping, shoppingToText, type GroupBy } from '../lib/shopping';
import { update, useProject } from '../store/store';
import { Empty, notify, NumField, Page, SelectField, TextField } from '../ui/ui';

const patch = (id: string, change: Partial<ShoppingItem>, markEdited = true) =>
  update((p) => ({ ...p, shopping: p.shopping.map((s) => (s.id === id ? { ...s, ...change, edited: markEdited && s.source === 'auto' ? true : s.edited } : s)) }));

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

function ItemRow({ item }: { item: ShoppingItem }) {
  const rooms = useProject().rooms;
  const [editing, setEditing] = useState(false);
  return (
    <li data-testid="shop-item">
      <div className="shop-item">
        <input type="checkbox" checked={item.done} aria-label={`נקנה: ${item.name}`} style={{ width: 26, height: 26 }} onChange={(e) => patch(item.id, { done: e.target.checked }, false)} />
        <span className={`grow ${item.done ? 'done-text' : ''}`}>
          <strong>{item.name}</strong>: <span data-testid="shop-qty">{formatNum(item.qty)}</span> {item.unit}{item.price !== null ? `, ${formatMoney(item.price)}` : ''}
        </span>
        {item.source === 'auto' && <span className={item.edited ? 'chip warn' : 'chip info'}>{item.edited ? 'נערך ידנית' : 'מחושב אוטומטית'}</span>}
        {item.source === 'decision' && <span className="chip ok">מהחלטה</span>}
        <button type="button" className="btn" aria-expanded={editing} aria-label={`${editing ? 'סגירה' : 'עריכה'}: ${item.name}`} onClick={() => setEditing(!editing)}>{editing ? 'סגירה' : 'עריכה'}</button>
      </div>
      {editing && (
        <div className="grid" style={{ padding: '8px 0 14px' }}>
          <TextField label="שם הפריט" value={item.name} onChange={(v) => patch(item.id, { name: v })} />
          <NumField label="כמות" value={item.qty} onChange={(v) => patch(item.id, { qty: v ?? 0 })} />
          <TextField label="יחידה" value={item.unit} onChange={(v) => patch(item.id, { unit: v })} />
          <NumField label="מחיר" suffix="₪" value={item.price} onChange={(v) => patch(item.id, { price: v })} />
          <SelectField label="חדר" value={item.roomId ?? ''} onChange={(v) => patch(item.id, { roomId: v || null })} options={[{ value: '', label: 'כללי' }, ...rooms.map((r) => ({ value: r.id, label: r.name }))]} />
          <SelectField label="קטגוריה" value={item.category} onChange={(v) => patch(item.id, { category: v })} options={SHOPPING_CATEGORIES.includes(item.category as never) ? SHOPPING_CATEGORIES : [...SHOPPING_CATEGORIES, item.category]} />
          {item.source === 'auto' && item.edited && (
            <button type="button" className="btn" onClick={() => patch(item.id, { edited: false }, false)}>חזרה לחישוב אוטומטי</button>
          )}
          <button type="button" className="btn btn-danger" onClick={() => update((p) => ({ ...p, shopping: p.shopping.filter((s) => s.id !== item.id) }))}>מחיקת הפריט</button>
        </div>
      )}
    </li>
  );
}

export function Shopping() {
  const project = useProject();
  const [by, setBy] = useState<GroupBy>('room');
  const [name, setName] = useState('');
  const [qty, setQty] = useState<number | null>(1);
  const [category, setCategory] = useState<string>('אחר');
  const [roomId, setRoomId] = useState('');
  const groups = groupShopping(project, by);
  const total = round(project.shopping.reduce((sum, s) => sum + (s.price ?? 0), 0), 2);

  const add = () => {
    update((p) => ({
      ...p,
      shopping: [...p.shopping, { id: newId('shop'), name: name.trim(), qty: qty ?? 1, unit: "יח'", roomId: roomId || null, category, price: null, done: false, source: 'manual', autoKey: null, edited: false, note: '' }],
    }));
    setName('');
    setQty(1);
  };

  return (
    <Page
      title="קניות"
      intro="צבע, ריצוף ווילונות מחושבים אוטומטית ממידות החדרים. פריט שעורכים ידנית לא ישתנה יותר מעצמו."
      actions={
        <button
          type="button"
          className="btn btn-primary"
          disabled={project.shopping.length === 0}
          onClick={async () => notify((await copyText(shoppingToText(project, by))) ? 'הרשימה הועתקה. אפשר להדביק אותה בהודעה.' : 'ההעתקה נכשלה.', undefined)}
        >העתק רשימה</button>
      }
    >
      <div className="row" role="group" aria-label="קיבוץ הרשימה" style={{ marginBottom: 12 }}>
        <span>קיבוץ לפי:</span>
        <button type="button" className="btn" aria-pressed={by === 'room'} onClick={() => setBy('room')}>חדר</button>
        <button type="button" className="btn" aria-pressed={by === 'category'} onClick={() => setBy('category')}>קטגוריה</button>
      </div>
      {project.shopping.length === 0 && <Empty>הרשימה ריקה. הוסיפו מידות לחדרים, או הוסיפו פריט למטה.</Empty>}
      {groups.map((g) => (
        <section key={g.title} className="card" aria-label={g.title} data-testid="shop-group">
          <h2>{g.title}</h2>
          <ul>{g.items.map((item) => <ItemRow key={item.id} item={item} />)}</ul>
        </section>
      ))}
      {total > 0 && <p><strong>סך המחירים שהוזנו: {formatMoney(total)}</strong></p>}
      <form className="card" onSubmit={(e) => { e.preventDefault(); if (name.trim()) add(); }}>
        <h2>הוספת פריט</h2>
        <div className="grid">
          <TextField label="מה לקנות?" value={name} onChange={setName} />
          <NumField label="כמות" value={qty} onChange={setQty} />
          <SelectField label="קטגוריה" value={category} onChange={setCategory} options={SHOPPING_CATEGORIES} />
          <SelectField label="חדר" value={roomId} onChange={setRoomId} options={[{ value: '', label: 'כללי' }, ...project.rooms.map((r) => ({ value: r.id, label: r.name }))]} />
          <button type="submit" className="btn btn-primary" disabled={!name.trim()}>הוספה לרשימה</button>
        </div>
      </form>
    </Page>
  );
}
