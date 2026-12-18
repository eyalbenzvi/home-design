import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { newId, ROOM_TYPES } from '../lib/schema';
import { boxMeters, pixelsPerMeter, type Box } from '../parsers/planVision';
import type { PlanVisual } from '../parsers/planBrowser';
import { Check, NumField, SelectField, TextField } from '../ui/ui';

export interface PlanRoomChoice { name: string; type: string; width: number | null; length: number | null; /** פינת החדר בגיליון, במטרים */ x: number | null; y: number | null; /** רהיטים שסומנו בתוך החדר, במטרים ביחס לפינת החדר */ items?: PlanItemChoice[] }
export interface PlanItemChoice { name: string; cx: number; cz: number; spanX: number; spanZ: number }
interface PlanBox extends Box { id: string; name: string; type: string; use: boolean; sure: boolean; furniture?: boolean }
type Corner = 'nw' | 'ne' | 'sw' | 'se';
type Drag = { id: string; kind: 'move' | Corner | 'new'; startX: number; startY: number; orig: Box };

const SCALES = [20, 25, 50, 100, 200];
const MIN_BOX = 12;

export function PlanWorkspace(props: {
  plan: PlanVisual;
  busy: boolean;
  onPage: (pageNo: number) => void;
  onConfirm: (rooms: PlanRoomChoice[], savePlan: boolean) => void;
  onClose: () => void;
}) {
  const { plan } = props;
  const imgW = plan.canvas.width;
  const imgH = plan.canvas.height;
  const [boxes, setBoxes] = useState<PlanBox[]>(() => plan.rooms.map((r) => ({ ...r, id: newId('box'), use: true })));
  const [scale, setScale] = useState<number | null>(plan.scale);
  const [calibrated, setCalibrated] = useState<number | null>(null);
  const [mode, setMode] = useState<'idle' | 'draw' | 'furniture' | 'calibrate'>('idle');
  const [points, setPoints] = useState<{ x: number; y: number }[]>([]);
  const [knownCm, setKnownCm] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [savePlan, setSavePlan] = useState(true);
  const [imageUrl, setImageUrl] = useState('');
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  useEffect(() => {
    let url = '';
    let alive = true;
    plan.canvas.toBlob((blob) => {
      if (!blob || !alive) return;
      url = URL.createObjectURL(blob);
      setImageUrl(url);
    }, 'image/png');
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [plan.canvas]);

  // פיקסלים למטר: כיול ידני גובר, אחריו קנה המידה של השרטוט (רק ב-PDF, שבו גודל הדף ידוע)
  const ppm = calibrated ?? (plan.dpi && scale ? pixelsPerMeter(plan.dpi, scale) : null);
  const dims = (b: Box) => (ppm ? boxMeters(b, ppm) : null);
  const dimsText = (b: Box) => {
    const d = dims(b);
    return d ? `${d.width} על ${d.length} מטר, ${d.area} מ"ר` : 'בלי מידות, חסר קנה מידה';
  };

  const toImage = (e: { clientX: number; clientY: number }) => {
    const rect = stage.current!.getBoundingClientRect();
    return {
      x: Math.min(imgW, Math.max(0, ((e.clientX - rect.left) / rect.width) * imgW)),
      y: Math.min(imgH, Math.max(0, ((e.clientY - rect.top) / rect.height) * imgH)),
    };
  };
  const patch = (id: string, change: Partial<PlanBox>) => setBoxes((list) => list.map((b) => (b.id === id ? { ...b, ...change } : b)));
  const normalize = (b: Box): Box => ({ x0: Math.min(b.x0, b.x1), y0: Math.min(b.y0, b.y1), x1: Math.max(b.x0, b.x1), y1: Math.max(b.y0, b.y1) });

  const startDrag = (e: ReactPointerEvent, id: string, kind: Drag['kind']) => {
    if (mode !== 'idle') return;
    e.stopPropagation();
    e.preventDefault();
    const box = boxes.find((b) => b.id === id);
    if (!box) return;
    const p = toImage(e);
    drag.current = { id, kind, startX: p.x, startY: p.y, orig: { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 } };
    stage.current!.setPointerCapture(e.pointerId);
    setSelected(id);
  };

  const onStageDown = (e: ReactPointerEvent) => {
    const p = toImage(e);
    if (mode === 'calibrate') {
      setPoints((list) => (list.length >= 2 ? [p] : [...list, p]));
      return;
    }
    if (mode !== 'draw' && mode !== 'furniture') return;
    e.preventDefault();
    const id = newId('box');
    const furniture = mode === 'furniture';
    const count = boxes.filter((b) => !!b.furniture === furniture).length + 1;
    setBoxes((list) => [...list, { id, name: furniture ? `רהיט ${count}` : `חדר ${count}`, type: 'אחר', use: true, sure: true, furniture, x0: p.x, y0: p.y, x1: p.x, y1: p.y }]);
    drag.current = { id, kind: 'new', startX: p.x, startY: p.y, orig: { x0: p.x, y0: p.y, x1: p.x, y1: p.y } };
    stage.current!.setPointerCapture(e.pointerId);
    setSelected(id);
  };

  const onStageMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = toImage(e);
    const dx = p.x - d.startX;
    const dy = p.y - d.startY;
    const o = d.orig;
    let next: Box;
    if (d.kind === 'move') {
      const mx = Math.min(imgW - o.x1, Math.max(-o.x0, dx));
      const my = Math.min(imgH - o.y1, Math.max(-o.y0, dy));
      next = { x0: o.x0 + mx, y0: o.y0 + my, x1: o.x1 + mx, y1: o.y1 + my };
    } else if (d.kind === 'new') {
      next = normalize({ x0: o.x0, y0: o.y0, x1: p.x, y1: p.y });
    } else {
      next = normalize({
        x0: d.kind.endsWith('w') ? o.x0 + dx : o.x0,
        x1: d.kind.endsWith('e') ? o.x1 + dx : o.x1,
        y0: d.kind.startsWith('n') ? o.y0 + dy : o.y0,
        y1: d.kind.startsWith('s') ? o.y1 + dy : o.y1,
      });
    }
    patch(d.id, { ...next, sure: true });
  };

  const onStageUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === 'new') {
      setMode('idle');
      // לחיצה בלי גרירה לא יוצרת חדר
      setBoxes((list) => list.filter((b) => b.id !== d.id || (b.x1 - b.x0 >= MIN_BOX && b.y1 - b.y0 >= MIN_BOX)));
    }
  };

  const onBoxKey = (e: KeyboardEvent, box: PlanBox) => {
    const step = ppm ? ppm * 0.05 : 4;
    const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = delta[e.key];
    if (!move) return;
    e.preventDefault();
    // Shift משנה גודל, בלי Shift מזיז
    if (e.shiftKey) patch(box.id, { x1: Math.max(box.x0 + MIN_BOX, box.x1 + move[0]), y1: Math.max(box.y0 + MIN_BOX, box.y1 + move[1]) });
    else patch(box.id, { x0: box.x0 + move[0], x1: box.x1 + move[0], y0: box.y0 + move[1], y1: box.y1 + move[1] });
  };

  const applyCalibration = () => {
    if (points.length !== 2 || !knownCm || knownCm <= 0) return;
    const dist = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
    if (dist < 5) return;
    setCalibrated(dist / (knownCm / 100));
    setMode('idle');
    setPoints([]);
  };

  const roomBoxes = boxes.filter((b) => !b.furniture);
  const furnBoxes = boxes.filter((b) => b.furniture);
  const chosen = roomBoxes.filter((b) => b.use);
  /** החדר שמרכז הרהיט נמצא בתוכו */
  const roomOf = (f: PlanBox) => chosen.find((r) => {
    const cx = (f.x0 + f.x1) / 2;
    const cy = (f.y0 + f.y1) / 2;
    return cx >= r.x0 && cx <= r.x1 && cy >= r.y0 && cy <= r.y1;
  });
  const itemsOf = (r: PlanBox): PlanItemChoice[] => {
    if (!ppm) return [];
    const m = (px: number) => Math.round((px / ppm) * 100) / 100;
    return furnBoxes.filter((f) => roomOf(f)?.id === r.id).map((f) => ({ name: f.name.trim() || 'רהיט', cx: m((f.x0 + f.x1) / 2 - r.x0), cz: m((f.y0 + f.y1) / 2 - r.y0), spanX: m(f.x1 - f.x0), spanZ: m(f.y1 - f.y0) }));
  };
  const pct = (v: number, total: number) => `${(v / total) * 100}%`;
  const hint = useMemo(() => {
    if (mode === 'draw') return 'גררו מלבן על התוכנית, מפינה לפינה של החדר.';
    if (mode === 'furniture') return 'גררו מלבן על רהיט שמצויר בתוכנית, בתוך אחד החדרים שסומנו.';
    if (mode === 'calibrate') return points.length < 2 ? `לחצו על שתי נקודות שהמרחק ביניהן ידוע (למשל שני קצוות של קיר). נבחרו ${points.length} מתוך 2.` : 'הקלידו את המרחק בין שתי הנקודות.';
    return 'אפשר לגרור כל מלבן, ולמשוך את הפינות כדי לתקן. במקלדת: חיצים להזזה, Shift וחיצים לשינוי גודל.';
  }, [mode, points.length]);

  return (
    <div className="plan-workspace" data-testid="plan-workspace">
      <h3>התוכנית שלכם</h3>
      {plan.messages.map((m) => <p key={m} className="alert info">{m}</p>)}

      <div className="plan-tools">
        {plan.pageCount > 1 && (
          <SelectField
            label="עמוד"
            value={String(plan.pageNo)}
            options={Array.from({ length: plan.pageCount }, (_, i) => ({ value: String(i + 1), label: `עמוד ${i + 1} מתוך ${plan.pageCount}` }))}
            onChange={(v) => props.onPage(Number(v))}
          />
        )}
        {plan.dpi !== null && (
          <SelectField
            label="קנה מידה"
            value={scale ? String(scale) : ''}
            options={[{ value: '', label: 'לא ידוע' }, ...SCALES.map((s) => ({ value: String(s), label: `1:${s}` }))]}
            onChange={(v) => {
              setScale(v ? Number(v) : null);
              setCalibrated(null);
            }}
          />
        )}
        <div className="row">
          <button type="button" className={`btn ${mode === 'draw' ? 'btn-primary' : ''}`} aria-pressed={mode === 'draw'} onClick={() => setMode(mode === 'draw' ? 'idle' : 'draw')}>סימון חדר</button>
          <button type="button" className={`btn ${mode === 'furniture' ? 'btn-primary' : ''}`} aria-pressed={mode === 'furniture'} disabled={!ppm} onClick={() => setMode(mode === 'furniture' ? 'idle' : 'furniture')}>סימון רהיט</button>
          <button
            type="button"
            className={`btn ${mode === 'calibrate' ? 'btn-primary' : ''}`}
            aria-pressed={mode === 'calibrate'}
            onClick={() => {
              setPoints([]);
              setMode(mode === 'calibrate' ? 'idle' : 'calibrate');
            }}
          >כיול לפי מידה ידועה</button>
          <button type="button" className="btn" onClick={() => setZoom((z) => Math.min(4, z + 0.5))}>הגדלה</button>
          <button type="button" className="btn" disabled={zoom <= 1} onClick={() => setZoom((z) => Math.max(1, z - 0.5))}>הקטנה</button>
        </div>
      </div>

      <p className={ppm ? 'alert info' : 'alert warning'} role="status" data-testid="plan-scale">
        {calibrated
          ? 'המידות מחושבות לפי הכיול שלכם.'
          : ppm
            ? `המידות מחושבות לפי קנה מידה 1:${scale}${plan.scale === scale ? ', כפי שכתוב בשרטוט' : ''}. כדאי לוודא מול מידה אחת שאתם מכירים.`
            : plan.dpi !== null
              ? 'לא מצאנו קנה מידה בשרטוט. בחרו קנה מידה, או כיילו לפי מידה ידועה, כדי לקבל מידות.'
              : 'בתמונה אין קנה מידה אמין. כיילו לפי מידה ידועה כדי לקבל מידות.'}
      </p>
      <p>{hint}</p>

      {mode === 'calibrate' && points.length === 2 && (
        <div className="row" style={{ alignItems: 'end' }}>
          <NumField label="המרחק בין הנקודות" suffix='ס"מ' value={knownCm} onChange={setKnownCm} />
          <button type="button" className="btn btn-primary" disabled={!knownCm} onClick={applyCalibration}>אישור הכיול</button>
        </div>
      )}

      <div className="plan-scroll" dir="ltr" tabIndex={0} role="region" aria-label="תצוגת התוכנית">
        <div
          ref={stage}
          className={`plan-stage mode-${mode}`}
          style={{ width: `${zoom * 100}%`, aspectRatio: `${imgW} / ${imgH}` }}
          data-testid="plan-stage"
          onPointerDown={onStageDown}
          onPointerMove={onStageMove}
          onPointerUp={onStageUp}
          onPointerCancel={onStageUp}
        >
          {imageUrl && <img src={imageUrl} alt="התוכנית שהועלתה" draggable={false} />}
          {boxes.map((b) => (
            <div
              key={b.id}
              role="group"
              tabIndex={0}
              dir="rtl"
              aria-label={`${b.name}: ${dimsText(b)}`}
              className={`plan-box ${b.furniture ? 'furn' : ''} ${b.use ? '' : 'off'} ${b.sure ? '' : 'unsure'} ${selected === b.id ? 'selected' : ''}`}
              style={{ left: pct(b.x0, imgW), top: pct(b.y0, imgH), width: pct(b.x1 - b.x0, imgW), height: pct(b.y1 - b.y0, imgH) }}
              data-testid={b.furniture ? 'plan-furn' : 'plan-box'}
              onPointerDown={(e) => startDrag(e, b.id, 'move')}
              onFocus={() => setSelected(b.id)}
              onKeyDown={(e) => onBoxKey(e, b)}
            >
              <span className="plan-box-label">{b.name}</span>
              {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                <span key={corner} className={`plan-handle ${corner}`} onPointerDown={(e) => startDrag(e, b.id, corner)} />
              ))}
            </div>
          ))}
          {points.map((p, i) => <span key={i} className="plan-point" style={{ left: pct(p.x, imgW), top: pct(p.y, imgH) }} />)}
        </div>
      </div>

      <h3>החדרים בתוכנית</h3>
      {roomBoxes.length === 0 && <p>עוד לא סומנו חדרים. לחצו על "סימון חדר" וגררו מלבן על התוכנית.</p>}
      {roomBoxes.map((b, i) => {
        const d = dims(b);
        return (
          <div key={b.id} className={`line-card ${selected === b.id ? 'review' : ''}`} role="group" aria-label={`חדר ${i + 1} בתוכנית`} data-testid="plan-room" onFocus={() => setSelected(b.id)}>
            <Check label={`להוסיף: ${b.name} (${dimsText(b)})`} checked={b.use} onChange={(v) => patch(b.id, { use: v })} />
            {!b.sure && <p className="alert warning">הזיהוי של החדר הזה לא ודאי. בדקו שהמלבן מכסה את החדר, ותקנו בגרירה אם צריך.</p>}
            <div className="grid">
              <TextField label="שם החדר" value={b.name} onChange={(v) => patch(b.id, { name: v })} />
              <SelectField label="סוג החדר" value={b.type} options={ROOM_TYPES.map((t) => ({ value: t, label: t }))} onChange={(v) => patch(b.id, { type: v })} />
              {ppm && d && (
                <>
                  <NumField label="רוחב בתוכנית (מטר)" value={d.width} onChange={(v) => v && v > 0 && patch(b.id, { x1: b.x0 + v * ppm })} />
                  <NumField label="אורך בתוכנית (מטר)" value={d.length} onChange={(v) => v && v > 0 && patch(b.id, { y1: b.y0 + v * ppm })} />
                </>
              )}
            </div>
            <button type="button" className="btn btn-danger" aria-label={`הסרה: ${b.name}`} onClick={() => setBoxes((list) => list.filter((x) => x.id !== b.id))}>הסרה</button>
          </div>
        );
      })}

      {furnBoxes.length > 0 && <h3>רהיטים שסומנו בתוכנית</h3>}
      {furnBoxes.map((f) => {
        const d = dims(f);
        const home = roomOf(f);
        return (
          <div key={f.id} className={`line-card ${selected === f.id ? 'review' : ''}`} role="group" aria-label={`רהיט בתוכנית: ${f.name}`} data-testid="plan-furn-row" onFocus={() => setSelected(f.id)}>
            <TextField label="שם הרהיט" value={f.name} onChange={(v) => patch(f.id, { name: v })} />
            <p>{d ? `${d.width} על ${d.length} מטר. ` : ''}{home ? `ייכנס לחדר: ${home.name}.` : 'הרהיט לא נמצא בתוך חדר שסומן להוספה, ולכן לא יתווסף. גררו אותו לתוך חדר.'}</p>
            <button type="button" className="btn btn-danger" aria-label={`הסרה: ${f.name}`} onClick={() => setBoxes((list) => list.filter((x) => x.id !== f.id))}>הסרה</button>
          </div>
        );
      })}

      <Check label="לשמור את קובץ התוכנית גם במסמכים" checked={savePlan} onChange={setSavePlan} />
      <div className="row">
        <button
          type="button"
          className="btn btn-primary"
          disabled={chosen.length === 0 || props.busy}
          onClick={() => props.onConfirm(chosen.map((b) => ({ name: b.name.trim() || 'חדר', type: b.type, width: dims(b)?.width ?? null, length: dims(b)?.length ?? null, x: ppm ? Math.round((b.x0 / ppm) * 20) / 20 : null, y: ppm ? Math.round((b.y0 / ppm) * 20) / 20 : null, items: itemsOf(b) })), savePlan)}
        >הוספת {chosen.length} חדרים לבית</button>
        <button type="button" className="btn" onClick={props.onClose}>סגירת התוכנית</button>
      </div>
    </div>
  );
}
