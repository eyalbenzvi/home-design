import { useRef, useState } from 'react';
import { issueCounts, wallDistances, type Issue } from '../lib/layoutCheck';
import {
  FURNITURE_COLORS, FURNITURE_HEIGHT, FURNITURE_KINDS, furnitureKind, KIND_LABELS, orientFromBox, snapItem, type PlacedItem, type PlacedOpening,
  type RoomBox, type WallId,
} from '../lib/scene3d';
import { ITEM_EXTRA, newId, type Room, type RoomItem } from '../lib/schema';
import { removeFile, update, useProject } from '../store/store';
import { Check, NumField, SelectField, TextField } from '../ui/ui';
import { AddFurniture } from './AddFurniture';
import { FileImage } from './Decisions';
import { RoomPlanner, type Selection } from './RoomPlanner';

export interface RoomDetail { room: Room; box: RoomBox; openings: PlacedOpening[]; items: PlacedItem[]; issues: Issue[] }

const LEVEL_LABEL = { error: 'בעיה', warning: 'כדאי לתקן', info: 'טיפ' } as const;
const LEVEL_CLASS = { error: 'danger', warning: 'warning', info: 'info' } as const;
const fmt = (v: number) => String(Math.round(v * 100) / 100);

export function issueSummary(issues: readonly Issue[]): string {
  const c = issueCounts(issues);
  if (!issues.length) return 'לא נמצאו בעיות בסידור.';
  const n = (count: number, one: string, many: string) => (count === 1 ? one : `${count} ${many}`);
  const parts = [c.error && n(c.error, 'בעיה אחת', 'בעיות'), c.warning && n(c.warning, 'דבר אחד שכדאי לתקן', 'דברים שכדאי לתקן'), c.info && n(c.info, 'טיפ אחד', 'טיפים')].filter(Boolean);
  if (parts.length === 1 && (c.error === 1 || c.warning === 1 || c.info === 1)) return `נמצא: ${parts[0]}.`;
  return `נמצאו ${parts.join(', ')}.`;
}

/** רשימת הבעיות וההמלצות של חדר. */
export function IssueList({ issues, active, onShow }: { issues: Issue[]; active?: string | null; onShow?: (issue: Issue) => void }) {
  if (!issues.length) return null;
  return (
    <ul className="issue-list" aria-label="בעיות והמלצות">
      {issues.map((issue) => (
        <li key={issue.id} className={`alert ${LEVEL_CLASS[issue.level]} ${active === issue.id ? 'active' : ''}`} data-testid="layout-issue" data-level={issue.level} data-code={issue.code}>
          <strong><span className="chip">{LEVEL_LABEL[issue.level]}</span> {issue.title}</strong>
          <span>{issue.advice}</span>
          {onShow && issue.zones.length > 0 && (
            <button type="button" className="btn" aria-pressed={active === issue.id} onClick={() => onShow(issue)} aria-label={`הצגה בתוכנית: ${issue.title}`}>הצגה בתוכנית</button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** סידור הרהיטים בחדר: תוכנית לגרירה, פרטי הרהיט שנבחר, הוספת רהיטים ובדיקת הסידור. */
export function RoomDesigner({ detail }: { detail: RoomDetail }) {
  const { room, box, openings, items, issues } = detail;
  const accessible = useProject().settings.accessible;
  const [selection, setSelection] = useState<Selection>(null);
  const [activeIssue, setActiveIssue] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const history = useRef<Room[]>([]);
  const [undoCount, setUndoCount] = useState(0);

  const change = (fn: (r: Room) => Room) => {
    history.current = [...history.current.slice(-39), room];
    setUndoCount(history.current.length);
    update((p) => ({ ...p, rooms: p.rooms.map((r) => (r.id === room.id ? fn(r) : r)) }));
  };
  const undo = () => {
    const previous = history.current.pop();
    setUndoCount(history.current.length);
    if (previous) update((p) => ({ ...p, rooms: p.rooms.map((r) => (r.id === room.id ? previous : r)) }));
  };

  // ברגע שמזיזים רהיט אחד, כל הרהיטים מקובעים במקומם הנוכחי כדי שהאחרים לא יזוזו לבד
  const frozen = (r: Room): RoomItem[] => r.items.map((i) => {
    const p = items.find((x) => x.id === i.id);
    return p ? { ...i, width: p.w, depth: p.d, x: p.cx, y: p.cz, rot: Math.round((p.rot * 180) / Math.PI) } : i;
  });
  const frozenOpenings = (r: Room) => r.openings.map((o) => {
    const p = openings.find((x) => x.id === o.id);
    return p ? { ...o, wall: p.wall, offset: p.start, width: p.width } : o;
  });
  const setItem = (id: string, patch: (i: RoomItem) => RoomItem, freeze = true) =>
    change((r) => ({ ...r, items: (freeze ? frozen(r) : r.items).map((i) => (i.id === id ? patch(i) : i)) }));

  const moveItem = (id: string, cx: number, cz: number) => setItem(id, (i) => ({ ...i, x: cx, y: cz }));
  const rotate = (id: string, by = 90) => setItem(id, (i) => {
    const rot = (((i.rot + by) % 360) + 360) % 360;
    const snapped = snapItem(box, { w: i.width, d: i.depth, rot: (rot * Math.PI) / 180 }, i.x ?? box.w / 2, i.y ?? box.l / 2, 0.001);
    return { ...i, rot, x: snapped.cx, y: snapped.cz };
  });
  const remove = (id: string) => {
    const item = room.items.find((i) => i.id === id);
    change((r) => ({ ...r, items: r.items.filter((i) => i.id !== id) }));
    if (item?.imageFileId) {
      // הקובץ נמחק, ולכן אי אפשר לבטל את הפעולה הזאת ואת מה שלפניה
      removeFile(item.imageFileId);
      history.current = [];
      setUndoCount(0);
    }
    setSelection(null);
  };
  const duplicate = (id: string) => {
    const copyId = newId('item');
    change((r) => {
      const list = frozen(r);
      const src = list.find((i) => i.id === id);
      if (!src) return r;
      return { ...r, items: [...list, { ...src, id: copyId, x: null, y: null, imageFileId: null }] };
    });
    setSelection({ type: 'item', id: copyId });
  };
  const addItem = (item: RoomItem) => {
    change((r) => ({ ...r, items: [...r.items, item] }));
    setSelection({ type: 'item', id: item.id });
  };
  const draw = (cx: number, cz: number, spanX: number, spanZ: number) => {
    const o = orientFromBox(box, cx, cz, spanX, spanZ);
    addItem({ ...ITEM_EXTRA, id: newId('item'), name: 'רהיט חדש', width: o.width, depth: o.depth, rot: o.rot, x: cx, y: cz, kind: 'box' });
    setDrawing(false);
  };
  const autoArrange = () => change((r) => ({ ...r, items: r.items.map((i) => ({ ...i, x: null, y: null, rot: 0 })) }));
  const moveOpening = (id: string, wall: WallId, start: number) =>
    change((r) => ({ ...r, openings: frozenOpenings(r).map((o) => (o.id === id ? { ...o, wall, offset: start } : o)) }));
  const setOpening = (id: string, patch: Partial<Room['openings'][number]>) =>
    change((r) => ({ ...r, openings: frozenOpenings(r).map((o) => (o.id === id ? { ...o, ...patch } : o)) }));

  const selectedItem = selection?.type === 'item' ? room.items.find((i) => i.id === selection.id) : undefined;
  const placedItem = selectedItem && items.find((i) => i.id === selectedItem.id);
  const selectedOpening = selection?.type === 'opening' ? openings.find((o) => o.id === selection.id) : undefined;
  const dist = placedItem && wallDistances(box, placedItem);
  const colorOptions = [
    { value: '', label: 'ברירת מחדל' },
    ...FURNITURE_COLORS.map((c) => ({ value: c.id as string, label: c.label })),
    ...(selectedItem?.color && !FURNITURE_COLORS.some((c) => c.id === selectedItem.color) ? [{ value: selectedItem.color, label: 'צבע מהתמונה' }] : []),
  ];
  const showIssue = (issue: Issue) => {
    const next = activeIssue === issue.id ? null : issue.id;
    setActiveIssue(next);
    if (next && issue.itemIds[0]) setSelection({ type: 'item', id: issue.itemIds[0] });
    if (next) document.querySelector('[data-testid="planner"]')?.scrollIntoView({ block: 'nearest' });
  };

  return (
    <>
      <div className="card" data-testid="room-designer">
        <h2>סידור הרהיטים: {room.name}</h2>
        <p>גררו רהיט, דלת או חלון למקום הנכון. רהיט נצמד לקיר כשמקרבים אותו. במקלדת: Tab לבחירה, חצים להזזה, R לסיבוב.</p>
        <div className="row" role="group" aria-label="פעולות על התוכנית" style={{ marginBottom: 10 }}>
          <button type="button" className="btn" disabled={undoCount === 0} onClick={undo}>ביטול הפעולה האחרונה</button>
          <button type="button" className="btn" aria-pressed={drawing} onClick={() => setDrawing(!drawing)}>ציור רהיט על התוכנית</button>
          <button type="button" className="btn" disabled={room.items.length === 0} onClick={autoArrange}>סידור אוטומטי</button>
        </div>
        {drawing && <p className="alert info" role="status">גררו מלבן על רצפת החדר, בגודל ובמקום של הרהיט.</p>}
        <RoomPlanner
          box={box} openings={openings} items={items} issues={issues} selection={selection} activeIssue={activeIssue} drawing={drawing}
          onSelect={setSelection} onMoveItem={moveItem} onMoveOpening={moveOpening} onRotate={(id) => rotate(id)} onRemove={remove} onDraw={draw}
        />
        <p className="muted" style={{ marginTop: 8 }}>הפס הכהה מסמן את חזית הרהיט. אזורים צבועים הם מקומות שנמצאה בהם בעיה.</p>

        {selectedItem && placedItem && (
          <div className="sub" data-testid="item-panel" role="group" aria-label={`הרהיט שנבחר: ${selectedItem.name}`}>
            <h3>הרהיט שנבחר</h3>
            {selectedItem.imageFileId && <FileImage fileId={selectedItem.imageFileId} alt={`תמונה של ${selectedItem.name}`} />}
            <div className="grid">
              <TextField label="שם הרהיט" value={selectedItem.name} onChange={(v) => setItem(selectedItem.id, (i) => ({ ...i, name: v }))} />
              <NumField label="רוחב הרהיט" suffix="מטר" value={selectedItem.width} onChange={(v) => v && v > 0 && setItem(selectedItem.id, (i) => ({ ...i, width: v }))} />
              <NumField label="עומק הרהיט" suffix="מטר" value={selectedItem.depth} onChange={(v) => v && v > 0 && setItem(selectedItem.id, (i) => ({ ...i, depth: v }))} />
              <NumField label="גובה הרהיט" suffix="מטר" value={selectedItem.height} onChange={(v) => setItem(selectedItem.id, (i) => ({ ...i, height: v && v > 0 ? v : null }))} hint={`ריק = ${fmt(FURNITURE_HEIGHT[placedItem.kind])} מ'`} />
              <SelectField
                label="סוג הרהיט"
                value={selectedItem.kind ?? 'auto'}
                onChange={(v) => setItem(selectedItem.id, (i) => ({ ...i, kind: v === 'auto' ? null : v }))}
                options={[{ value: 'auto', label: `לפי השם (${KIND_LABELS[furnitureKind(selectedItem.name)]})` }, ...FURNITURE_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] }))]}
              />
              <SelectField label="צבע הרהיט" value={selectedItem.color ?? ''} onChange={(v) => setItem(selectedItem.id, (i) => ({ ...i, color: v || null }))} options={colorOptions} />
            </div>
            {dist && <p data-testid="item-distances">מרחק מהקירות: למעלה {fmt(dist.n)} מ', למטה {fmt(dist.s)} מ', שמאל {fmt(dist.w)} מ', ימין {fmt(dist.e)} מ'.</p>}
            <div className="row">
              <button type="button" className="btn" onClick={() => rotate(selectedItem.id)}>סיבוב ברבע סיבוב</button>
              <button type="button" className="btn" onClick={() => rotate(selectedItem.id, 15)}>סיבוב עדין</button>
              <button type="button" className="btn" onClick={() => duplicate(selectedItem.id)}>שכפול</button>
              <button type="button" className="btn btn-danger" onClick={() => remove(selectedItem.id)} aria-label={`הסרה: ${selectedItem.name}`}>הסרה</button>
            </div>
          </div>
        )}

        {selectedOpening && (
          <div className="sub" data-testid="opening-panel" role="group" aria-label="הפתח שנבחר">
            <h3>{selectedOpening.kind === 'door' ? 'הדלת שנבחרה' : 'החלון שנבחר'}</h3>
            <div className="grid">
              <NumField label="רוחב הפתח" suffix="מטר" value={selectedOpening.width} onChange={(v) => v && v > 0 && setOpening(selectedOpening.id, { width: v })} />
              <NumField label="מרחק מתחילת הקיר" suffix="מטר" value={selectedOpening.start} onChange={(v) => v !== null && v >= 0 && setOpening(selectedOpening.id, { offset: v })} />
            </div>
            {selectedOpening.kind === 'door' && (
              <div className="row">
                <button type="button" className="btn" onClick={() => setOpening(selectedOpening.id, { hinge: selectedOpening.hinge === 'start' ? 'end' : 'start' })}>העברת הציר לצד השני</button>
                <button type="button" className="btn" onClick={() => setOpening(selectedOpening.id, { swing: selectedOpening.swing === 'in' ? 'out' : 'in' })}>
                  {selectedOpening.swing === 'in' ? 'שהדלת תיפתח החוצה' : 'שהדלת תיפתח פנימה'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="card" data-testid="layout-check">
        <h2>בדיקת הסידור</h2>
        <p role="status" data-testid="layout-summary"><strong>{issueSummary(issues)}</strong></p>
        <Check label='לבדוק מעברים לפי כיסא גלגלים או הליכון (90 ס"מ)' checked={accessible} onChange={(v) => update((p) => ({ ...p, settings: { ...p.settings, accessible: v } }))} />
        {openings.every((o) => o.kind !== 'door') && room.items.length > 0 && <p className="alert info">בחדר אין דלת, ולכן המעברים לא נבדקו. הוסיפו דלת במסך החדרים.</p>}
        <IssueList issues={issues} active={activeIssue} onShow={showIssue} />
        <p className="muted">הבדיקה מחושבת לפי כללי אצבע מקובלים: 60 ס"מ למעבר מינימלי, 80 למעבר נוח, 60 מול דלתות ארון. היא עוזרת לתפוס טעויות, ואינה תחליף למדידה בבית עצמו.</p>
      </div>

      <AddFurniture onAdd={addItem} />
    </>
  );
}
