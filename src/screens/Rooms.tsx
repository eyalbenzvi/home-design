import { useState } from 'react';
import { fitCheck, formatNum, roomGeometry } from '../lib/calc';
import { ITEM_EXTRA, newId, OPENING_EXTRA, ROOM_STATUS, ROOM_TYPES, UserError, type Opening, type Room } from '../lib/schema';
import { detectFileKind, KIND_MIME } from '../lib/filetype';
import type { PlanVisual } from '../parsers/planBrowser';
import type { PlanRoom } from '../parsers/text';
import { addFile, update, useProject } from '../store/store';
import { orientFromBox, snapItem } from '../lib/scene3d';
import { PlanWorkspace, type PlanItemChoice } from './PlanWorkspace';
import { Check, confirmDialog, Empty, FileButton, notify, NumField, Page, SelectField, TextField } from '../ui/ui';

const patchRoom = (id: string, patch: Partial<Room>) =>
  update((p) => ({ ...p, rooms: p.rooms.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));

export function makeRoom(type: string, existing: Room[], dims?: { width: number | null; length: number | null; name?: string; plan?: Room['plan'] }): Room {
  const base = dims?.name ?? (type === 'אחר' ? 'חדר' : type);
  const same = existing.filter((r) => r.name === base || r.name.startsWith(`${base} `)).length;
  return {
    id: newId('room'), name: same ? `${base} ${same + 1}` : base, type, width: dims?.width ?? null, length: dims?.length ?? null,
    polygon: [], height: null, status: 'empty', openings: [], items: [], needs: { paint: true, flooring: false, curtains: true }, notes: '',
    finish: { floor: null, wall: null }, plan: dims?.plan ?? null,
  };
}

const polygonToText = (room: Room) => room.polygon.map((p) => `${p.x},${p.y}`).join('; ');
function textToPolygon(text: string): Room['polygon'] | null {
  if (!text.trim()) return [];
  const points = text.split(';').map((pair) => pair.trim().split(',').map((v) => Number(v.trim())));
  if (points.some((p) => p.length !== 2 || p.some((v) => !Number.isFinite(v)))) return null;
  return points.map(([x, y]) => ({ x, y }));
}

function Openings({ room }: { room: Room }) {
  const setOpenings = (openings: Opening[]) => patchRoom(room.id, { openings });
  const add = (kind: Opening['kind']) =>
    setOpenings([...room.openings, { id: newId('open'), kind, width: kind === 'door' ? 0.8 : 1.2, height: kind === 'door' ? 2.05 : 1.1, wall: null, ...OPENING_EXTRA }]);
  return (
    <div className="sub">
      <h3>פתחים</h3>
      {room.openings.length === 0 && <p className="muted">עדיין לא הוספתם דלתות או חלונות.</p>}
      {room.openings.map((o, i) => {
        const label = `${o.kind === 'door' ? 'דלת' : 'חלון'} ${room.openings.filter((x, j) => x.kind === o.kind && j <= i).length}`;
        return (
          <div key={o.id} className="grid" role="group" aria-label={label} style={{ marginBottom: 10 }}>
            <strong>{label}</strong>
            <NumField label={`רוחב ${label}`} suffix="מטר" value={o.width} onChange={(v) => setOpenings(room.openings.map((x) => (x.id === o.id ? { ...x, width: v ?? 0 } : x)))} />
            <NumField label={`גובה ${label}`} suffix="מטר" value={o.height} onChange={(v) => setOpenings(room.openings.map((x) => (x.id === o.id ? { ...x, height: v ?? 0 } : x)))} />
            <button type="button" className="btn btn-danger" onClick={() => setOpenings(room.openings.filter((x) => x.id !== o.id))}>הסרת {label}</button>
          </div>
        );
      })}
      <div className="row">
        <button type="button" className="btn" onClick={() => add('door')}>הוספת דלת</button>
        <button type="button" className="btn" onClick={() => add('window')}>הוספת חלון</button>
      </div>
    </div>
  );
}

function FitItems({ room }: { room: Room }) {
  const constants = useProject().settings.constants;
  const [name, setName] = useState('');
  const [width, setWidth] = useState<number | null>(null);
  const [depth, setDepth] = useState<number | null>(null);
  const doors = room.openings.filter((o) => o.kind === 'door' && o.width > 0).map((o) => o.width);
  const doorWidth = doors.length ? Math.max(...doors) : null;
  return (
    <div className="sub">
      <h3>האם הפריט ייכנס?</h3>
      <p className="muted">הזינו רהיט או מכשיר גדול. הבדיקה משווה אותו לרוחב הדלת ולגודל החדר.</p>
      <ul>
        {room.items.map((item) => {
          const result = fitCheck({ itemWidth: item.width, itemDepth: item.depth, doorWidth, roomWidth: room.width, roomLength: room.length, clearance: constants.fitClearance, doorSwing: constants.doorSwing });
          return (
            <li key={item.id} className="shop-item">
              <span className="grow">{item.name}: רוחב {item.width} מ', עומק {item.depth} מ'</span>
              {result.fits ? <span className="chip ok">נראה שייכנס</span> : (
                <span className="chip warn">
                  {result.reasons.includes('door') ? 'הפתח צר מדי' : ''}{result.reasons.length === 2 ? ', ' : ''}{result.reasons.includes('room') ? 'עמוק מדי לחדר' : ''}
                </span>
              )}
              <button type="button" className="btn btn-danger" onClick={() => patchRoom(room.id, { items: room.items.filter((x) => x.id !== item.id) })} aria-label={`הסרת ${item.name}`}>הסרה</button>
            </li>
          );
        })}
      </ul>
      <div className="grid" style={{ marginTop: 10 }}>
        <TextField label="שם הפריט" value={name} onChange={setName} />
        <NumField label="רוחב הפריט" suffix="מטר" value={width} onChange={setWidth} hint="הצד שעובר בפתח" />
        <NumField label="עומק הפריט" suffix="מטר" value={depth} onChange={setDepth} />
        <button
          type="button"
          className="btn"
          disabled={!name.trim() || !width}
          onClick={() => {
            patchRoom(room.id, { items: [...room.items, { id: newId('item'), name: name.trim(), width: width ?? 0, depth: depth ?? 0, ...ITEM_EXTRA }] });
            setName(''); setWidth(null); setDepth(null);
          }}
        >בדיקת הפריט</button>
      </div>
    </div>
  );
}

function RoomCard({ room, defaultHeight, open }: { room: Room; defaultHeight: number; open: boolean }) {
  const geo = roomGeometry(room, defaultHeight);
  const [polyText, setPolyText] = useState(polygonToText(room));
  const [polyError, setPolyError] = useState(false);
  return (
    <details className="card" open={open} data-testid="room-card">
      <summary>
        <span>{room.name}</span>
        <span className={`chip ${room.status}`}>{ROOM_STATUS[room.status]}</span>
        {geo && <span className="muted">{formatNum(geo.area)} מ"ר</span>}
      </summary>
      <p><a className="btn" href={`#/view3d/${room.id}`}>הדמיה תלת ממדית של החדר</a></p>
      <div className="grid">
        <TextField label="שם החדר" value={room.name} onChange={(v) => patchRoom(room.id, { name: v })} />
        <SelectField label="סטטוס" value={room.status} onChange={(v) => patchRoom(room.id, { status: v as Room['status'] })} options={Object.entries(ROOM_STATUS).map(([value, label]) => ({ value, label }))} />
        <NumField label="רוחב" suffix="מטר" value={room.width} onChange={(v) => patchRoom(room.id, { width: v })} />
        <NumField label="אורך" suffix="מטר" value={room.length} onChange={(v) => patchRoom(room.id, { length: v })} />
        <NumField label="גובה תקרה" suffix="מטר" value={room.height} onChange={(v) => patchRoom(room.id, { height: v })} hint={`ריק = ${defaultHeight} מ'`} />
      </div>
      {geo ? (
        <p style={{ marginTop: 12 }} data-testid="room-geometry">
          שטח: <strong>{formatNum(geo.area)} מ"ר</strong>, היקף: <strong>{formatNum(geo.perimeter)} מ'</strong>, נפח: <strong>{formatNum(geo.volume)} מ"ק</strong>
        </p>
      ) : (
        <p className="muted" style={{ marginTop: 12 }}>הזינו רוחב ואורך כדי לראות שטח, היקף ונפח. אפשר גם <a href="#/measure">למדוד במצלמה</a>.</p>
      )}
      <Openings room={room} />
      <div className="sub">
        <h3>מה צריך לחדר הזה?</h3>
        <p className="muted">מה שמסומן נכנס אוטומטית לרשימת הקניות, לפי המידות.</p>
        <Check label="צבע לקירות" checked={room.needs.paint} onChange={(v) => patchRoom(room.id, { needs: { ...room.needs, paint: v } })} />
        <Check label="ריצוף" checked={room.needs.flooring} onChange={(v) => patchRoom(room.id, { needs: { ...room.needs, flooring: v } })} />
        <Check label="וילונות לחלונות" checked={room.needs.curtains} onChange={(v) => patchRoom(room.id, { needs: { ...room.needs, curtains: v } })} />
      </div>
      <FitItems room={room} />
      <div className="sub">
        <TextField
          label="חדר לא מלבני? נקודות הפינות במטרים"
          value={polyText}
          placeholder="0,0; 4,0; 4,3; 2,3; 2,5; 0,5"
          hint={polyError ? 'הפורמט לא תקין. כותבים x,y לכל פינה, עם נקודה-פסיק בין הפינות.' : 'לא חובה. כשיש לפחות 3 פינות, השטח מחושב לפיהן ולא לפי רוחב ואורך.'}
          onChange={(v) => {
            setPolyText(v);
            const polygon = textToPolygon(v);
            setPolyError(polygon === null);
            if (polygon) patchRoom(room.id, { polygon });
          }}
        />
        <TextField label="הערות" value={room.notes} onChange={(v) => patchRoom(room.id, { notes: v })} />
      </div>
      <div className="row end" style={{ marginTop: 12 }}>
        <button
          type="button"
          className="btn btn-danger"
          onClick={async () => {
            if (await confirmDialog({ title: 'מחיקת חדר', message: `למחוק את "${room.name}"? פריטי קנייה אוטומטיים של החדר יוסרו.`, confirmLabel: 'מחיקה', danger: true })) {
              update((p) => ({ ...p, rooms: p.rooms.filter((r) => r.id !== room.id) }));
            }
          }}
        >מחיקת החדר</button>
      </div>
    </details>
  );
}

function PlanImport() {
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<(PlanRoom & { use: boolean })[] | null>(null);
  const [messages, setMessages] = useState<string[]>([]);
  const [plan, setPlan] = useState<PlanVisual | null>(null);
  const [source, setSource] = useState<{ name: string; data: Uint8Array } | null>(null);

  const failure = (err: unknown) => setMessages([err instanceof UserError ? err.message : 'לא הצלחנו לנתח את התוכנית. אפשר להוסיף חדרים ידנית.']);

  /** פותח את התוכנית כתמונה, עם החדרים שזוהו מהקירות. */
  const openVisual = async (data: Uint8Array, pageNo = 1) => {
    setBusy(true);
    try {
      const { readPlan } = await import('../parsers/planBrowser');
      const result = await readPlan(data, pageNo);
      setPlan(result);
      return result;
    } catch (err) {
      failure(err);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const analyze = async (name: string, data: Uint8Array) => {
    setBusy(true);
    setFound(null);
    setMessages([]);
    setPlan(null);
    setSource({ name, data });
    try {
      const [{ analyzePlanFile }, { browserEnv }] = await Promise.all([import('../parsers/extract'), import('../parsers/browserEnv')]);
      const measured = (rooms: PlanRoom[]) => rooms.filter((r) => (r.width && r.length) || r.area);
      // 1. תוכנית עם טקסט ומידות כתובות (למשל PDF שהופק מתוכנת שרטוט פשוטה): קוראים ישר מהטקסט
      const textOnly = await analyzePlanFile(data, { ...browserEnv, ocr: undefined, rasterize: undefined }).catch(() => null);
      if (textOnly && measured(textOnly.rooms).length > 0) {
        setFound(textOnly.rooms.map((r) => ({ ...r, use: true })));
        return;
      }
      // 2. שרטוט אדריכלי או סריקה: שמות החדרים מ-OCR, והמידות מהקירות ומקנה המידה
      const visual = await openVisual(data);
      if (!visual || (visual.rooms.length > 0 && visual.dpi && visual.scale)) return;
      // 3. תמונה של סקיצה עם מידות כתובות: אם OCR קורא מידות, הן עדיפות על תוכנית בלי קנה מידה
      setBusy(true);
      const scanned = await analyzePlanFile(data, browserEnv).catch(() => null);
      if (scanned && measured(scanned.rooms).length > 0) {
        setFound(scanned.rooms.map((r) => ({ ...r, use: true })));
        setPlan(null);
      }
    } catch (err) {
      failure(err);
    } finally {
      setBusy(false);
    }
  };

  const savePlanFile = () => {
    if (!source) return;
    const kind = detectFileKind(source.data);
    const fileId = addFile(source.name, source.data, KIND_MIME[kind]);
    update((p) => ({ ...p, documents: [...p.documents, { id: newId('doc'), name: source.name.replace(/\.[^.]+$/, ''), type: 'תוכנית', fileId, addedAt: new Date().toISOString(), notes: '' }] }));
  };

  const addRooms = (chosen: { name: string; type: string; width: number | null; length: number | null; area?: number | null; plan?: Room['plan']; items?: PlanItemChoice[] }[]) => {
    update((p) => {
      const rooms = [...p.rooms];
      for (const r of chosen) {
        let { width, length } = r;
        // כשיש רק שטח, מציבים ריבוע שקול כדי שהחישובים יעבדו, והדייר יתקן
        if (!width && !length && r.area) width = length = Math.round(Math.sqrt(r.area) * 100) / 100;
        const room = makeRoom(r.type, rooms, { width, length, name: r.name, plan: r.plan ?? null });
        // רהיטים שסומנו על התוכנית נכנסים במקום שבו צוירו, עם הגב לקיר הקרוב
        if (width && length) {
          for (const it of r.items ?? []) {
            const box = { w: width, l: length, h: 2.6, approx: false, reason: '' as const };
            const o = orientFromBox(box, it.cx, it.cz, it.spanX, it.spanZ);
            // סימון שגולש מעט מעבר לקיר מוחזר לתוך החדר
            const at = snapItem(box, { w: o.width, d: o.depth, rot: (o.rot * Math.PI) / 180 }, it.cx, it.cz, 0.05);
            room.items.push({ ...ITEM_EXTRA, id: newId('item'), name: it.name, width: o.width, depth: o.depth, rot: o.rot, x: at.cx, y: at.cz });
          }
        }
        rooms.push(room);
      }
      return { ...p, rooms };
    });
    notify(`נוספו ${chosen.length} חדרים מהתוכנית. בדקו את המידות.`);
    setFound(null);
    setPlan(null);
    setMessages([]);
  };

  return (
    <div className="card">
      <h2>יש לכם תוכנית של הבית?</h2>
      <p>העלו PDF או תמונה של התוכנית. נזהה את החדרים ואת המידות שלהם מתוך השרטוט, ואתם תבדקו ותתקנו על גבי התוכנית לפני ההוספה. קובצי DWG לא נתמכים, מומלץ לייצא PDF.</p>
      <FileButton label="העלאת תוכנית" accept=".pdf,image/*,.heic" testId="plan-file" onFile={(name, data) => void analyze(name, data)} />
      {busy && <p role="status" style={{ marginTop: 10 }}>קוראים את התוכנית. בשרטוט גדול זה יכול לקחת עד חצי דקה...</p>}
      {messages.map((m) => <p key={m} className="alert info" style={{ marginTop: 10 }}>{m}</p>)}
      {found && found.length > 0 && (
        <div style={{ marginTop: 12 }} data-testid="plan-results">
          <h3>זה מה שזיהינו. סמנו מה להוסיף:</h3>
          {found.map((r, i) => (
            <Check
              key={`${r.name}-${i}`}
              label={`${r.name}${r.width && r.length ? `: ${r.width} על ${r.length} מטר` : r.area ? `: ${r.area} מ"ר` : ' (בלי מידות)'}`}
              checked={r.use}
              onChange={(v) => setFound(found.map((x, j) => (j === i ? { ...x, use: v } : x)))}
            />
          ))}
          <div className="row">
            <button type="button" className="btn btn-primary" disabled={!found.some((r) => r.use)} onClick={() => addRooms(found.filter((r) => r.use))}>הוספת החדרים שסומנו</button>
            {!plan && source && <button type="button" className="btn" disabled={busy} onClick={() => void openVisual(source.data)}>סימון חדרים על התוכנית</button>}
          </div>
        </div>
      )}
      {plan && source && (
        <PlanWorkspace
          key={`${source.name}-${plan.pageNo}`}
          plan={plan}
          busy={busy}
          onPage={(pageNo) => void openVisual(source.data, pageNo)}
          onConfirm={(rooms, keep) => {
            if (keep) savePlanFile();
            // גיליון = קובץ ועמוד, כדי שחדרים מאותו שרטוט ישמרו על המיקום היחסי בהדמיה
            const sheet = `${source.name}#${plan.pageNo}`;
            addRooms(rooms.map((r) => ({ ...r, plan: r.x !== null && r.y !== null ? { x: r.x, y: r.y, sheet } : null })));
          }}
          onClose={() => setPlan(null)}
        />
      )}
    </div>
  );
}

export function Rooms() {
  const project = useProject();
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  const defaultHeight = project.profile.ceilingHeight || project.settings.constants.ceilingHeight;
  const add = (type: string) =>
    update((p) => {
      const room = makeRoom(type, p.rooms);
      setLastAdded(room.id);
      return { ...p, rooms: [...p.rooms, room] };
    });

  return (
    <Page title="חדרים" intro="הוסיפו את החדרים בבית, עם מידות ופתחים. מהמידות מחושבים צבע, ריצוף ווילונות.">
      <div className="card">
        <h2>הוספת חדר</h2>
        <div className="chips" role="group" aria-label="סוגי חדרים">
          {ROOM_TYPES.map((t) => (
            <button key={t} type="button" className="btn" onClick={() => add(t)}>{t}</button>
          ))}
        </div>
      </div>
      {project.rooms.length === 0 ? <Empty>עדיין אין חדרים. בחרו סוג חדר למעלה כדי להתחיל.</Empty> : (
        project.rooms.map((room) => <RoomCard key={room.id} room={room} defaultHeight={defaultHeight} open={room.id === lastAdded} />)
      )}
      <PlanImport />
    </Page>
  );
}
