import { useEffect, useMemo, useRef, useState } from 'react';
import {
  defaultFloor, describeRoom, FLOOR_KINDS, FLOOR_LABELS, houseLayout, layoutOpenings, neighbourGap, placeFurniture, planWall, roomBox, WALL_COLORS, WALL_IDS, WALL_LABELS,
  wallHex, type FloorKind, type WallId,
} from '../lib/scene3d';
import { checkLayout, type Issue } from '../lib/layoutCheck';
import type { Project, Room } from '../lib/schema';
import { update, useProject } from '../store/store';
import { Viewer, webglAvailable, type DayTime, type Nudge, type RoomSpec, type ViewMode } from '../three/viewer';
import { download, Empty, go, notify, Page, SelectField } from '../ui/ui';
import { IssueList, issueSummary, RoomDesigner, type RoomDetail } from './RoomDesigner';

const ALL = 'all';
const DAY_OPTIONS: { value: DayTime; label: string }[] = [
  { value: 'morning', label: 'בוקר' },
  { value: 'noon', label: 'צהריים' },
  { value: 'evening', label: 'לפנות ערב' },
  { value: 'night', label: 'לילה, עם תאורה' },
];

interface Built { specs: RoomSpec[]; text: string[]; warnings: string[]; details: RoomDetail[] }

/** האזורים הבעייתיים, לציור על הרצפה בתלת ממד. */
function zonesOf(issues: Issue[]): RoomSpec['zones'] {
  return issues.filter((i) => i.level !== 'info').flatMap((i) => i.zones.map((z) => ({
    level: i.level as 'error' | 'warning',
    points: z.shape === 'poly' ? z.points.map((p): [number, number] => [p.x, p.z]) : Array.from({ length: 20 }, (_, k): [number, number] => [z.x + z.r * Math.cos((k / 20) * 2 * Math.PI), z.z + z.r * Math.sin((k / 20) * 2 * Math.PI)]),
  })));
}

function buildSpecs(project: Project, selected: string): Built {
  const defaultHeight = project.profile.ceilingHeight || project.settings.constants.ceilingHeight;
  const rooms = selected === ALL ? project.rooms : project.rooms.filter((r) => r.id === selected);
  const whole = rooms.length > 1;
  const boxes = rooms.map((r) => roomBox(r, defaultHeight));
  const slots = whole ? houseLayout(rooms.map((r, i) => ({ id: r.id, w: boxes[i].w, l: boxes[i].l, plan: r.plan }))) : rooms.map((r) => ({ roomId: r.id, x: 0, z: 0, fromPlan: false }));
  const text: string[] = [];
  const warnings: string[] = [];
  const details: RoomDetail[] = [];
  const specs = rooms.map((room, i): RoomSpec => {
    // בתצוגת כל הבית עובי הקיר נקבע לפי המרווח לחדרים השכנים, כדי שקירות לא יחדרו זה לזה
    const rects = slots.map((s, j) => ({ x: s.x, z: s.z, w: boxes[j].w, l: boxes[j].l }));
    const { inset, wallT } = whole ? planWall(neighbourGap(rects[i], rects.filter((_, j) => j !== i))) : { inset: 0, wallT: 0.1 };
    const box = inset ? { ...boxes[i], w: Math.max(0.5, boxes[i].w - 2 * inset), l: Math.max(0.5, boxes[i].l - 2 * inset) } : boxes[i];
    const openings = layoutOpenings(room, box);
    const items = placeFurniture(room, box, openings);
    const issues = checkLayout(box, openings, items, { accessible: project.settings.accessible });
    details.push({ room, box, openings, items, issues });
    text.push(describeRoom(room.name, boxes[i], openings, items));
    if (box.reason === 'missing') warnings.push(`${room.name}: חסרות מידות, ולכן החדר מוצג בגודל משוער. הזינו רוחב ואורך במסך החדרים.`);
    if (box.reason === 'polygon') warnings.push(`${room.name}: החדר אינו מלבן. ההדמיה מציגה את המלבן שמקיף אותו.`);
    for (const it of items) if (!it.fits) warnings.push(`${room.name}: לא נמצא מקום פנוי ליד קיר בשביל "${it.name}". הוא מוצג במרכז החדר.`);
    const zones = zonesOf(issues);
    return {
      id: room.id, name: room.name, x: slots[i].x + inset, z: slots[i].z + inset, box, openings, items,
      floor: room.finish.floor ?? defaultFloor(room.type), wallColor: wallHex(room.finish.wall), wallT, zones,
    };
  });
  return { specs, text, warnings, details };
}

const patchRoom = (id: string, change: (room: Room) => Room) => update((p) => ({ ...p, rooms: p.rooms.map((r) => (r.id === id ? change(r) : r)) }));

function Finishes({ room }: { room: Room }) {
  const floor = room.finish.floor ?? defaultFloor(room.type);
  return (
    <div className="card" data-testid="view3d-finishes">
      <h2>גימור: {room.name}</h2>
      <div className="grid wide">
        <SelectField
          label="ריצוף"
          value={floor}
          onChange={(v) => patchRoom(room.id, (r) => ({ ...r, finish: { ...r.finish, floor: v as FloorKind } }))}
          options={FLOOR_KINDS.map((k) => ({ value: k, label: FLOOR_LABELS[k] }))}
        />
        <SelectField
          label="צבע קירות"
          value={room.finish.wall ?? WALL_COLORS[0].id}
          onChange={(v) => patchRoom(room.id, (r) => ({ ...r, finish: { ...r.finish, wall: v } }))}
          options={WALL_COLORS.map((c) => ({ value: c.id, label: c.label }))}
        />
      </div>
      {room.openings.length > 0 && (
        <>
          <h3 style={{ marginTop: 14 }}>על איזה קיר כל פתח?</h3>
          <div className="grid wide">
            {room.openings.map((o, i) => {
              const label = `${o.kind === 'door' ? 'דלת' : 'חלון'} ${room.openings.filter((x, j) => x.kind === o.kind && j <= i).length}`;
              return (
                <SelectField
                  key={o.id}
                  label={label}
                  value={o.wall ?? 'auto'}
                  onChange={(v) => patchRoom(room.id, (r) => ({ ...r, openings: r.openings.map((x) => (x.id === o.id ? { ...x, wall: v === 'auto' ? null : (v as WallId), offset: null } : x)) }))}
                  options={[{ value: 'auto', label: 'בחירה אוטומטית' }, ...WALL_IDS.map((w) => ({ value: w, label: WALL_LABELS[w] }))]}
                />
              );
            })}
          </div>
        </>
      )}
      <p className="muted" style={{ marginTop: 12 }}>
        מידות החדר ומספר הפתחים מעדכנים ב<a href="#/rooms">מסך החדרים</a>. את מיקום הפתחים והרהיטים משנים בגרירה בתוכנית שלמעלה.
      </p>
    </div>
  );
}

export function View3D({ sub }: { sub: string[] }) {
  const project = useProject();
  const requested = sub[0] && project.rooms.some((r) => r.id === sub[0]) ? sub[0] : null;
  const selected = requested ?? (project.rooms.length === 1 ? project.rooms[0].id : ALL);
  const [mode, setMode] = useState<ViewMode>('orbit');
  const [day, setDay] = useState<DayTime>('noon');
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Viewer | null>(null);

  const built = useMemo(() => buildSpecs(project, selected), [project, selected]);
  const single = built.specs.length === 1;
  const activeMode: ViewMode = single ? mode : 'orbit';
  const hasRooms = project.rooms.length > 0;

  // המצב העדכני, בשביל הרגע שבו המנוע מוכן
  const latest = useRef({ specs: built.specs, mode: activeMode, day });
  useEffect(() => {
    latest.current = { specs: built.specs, mode: activeMode, day };
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage || !hasRooms) return;
    if (!webglAvailable()) {
      setFailed(true);
      return;
    }
    let viewer: Viewer | null = null;
    let observer: ResizeObserver | null = null;
    // הקמת המנוע כבדה (הידור שיידרים ומפת סביבה), ולכן היא נדחית עד אחרי שהמסך וההודעה "מכינים" מוצגים
    const timer = window.setTimeout(() => {
      try {
        viewer = new Viewer(canvas);
      } catch {
        setFailed(true);
        return;
      }
      const v = viewer;
      viewerRef.current = v;
      v.onFrame = () => {
        stage.dataset.frames = String(v.frames);
        setReady(true);
      };
      observer = new ResizeObserver(() => v.resize(stage.clientWidth, stage.clientHeight));
      observer.observe(stage);
      v.resize(stage.clientWidth, stage.clientHeight);
      v.setDay(latest.current.day);
      v.setRooms(latest.current.specs);
      v.setMode(latest.current.mode);
    }, 60);
    const lost = (e: Event) => {
      e.preventDefault();
      setReady(false);
    };
    canvas.addEventListener('webglcontextlost', lost);
    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      viewer?.dispose();
      viewerRef.current = null;
    };
  }, [hasRooms]);

  useEffect(() => {
    viewerRef.current?.setRooms(built.specs);
  }, [built]);
  useEffect(() => {
    viewerRef.current?.setMode(activeMode);
  }, [activeMode, selected]);
  useEffect(() => {
    viewerRef.current?.setDay(day);
  }, [day]);

  if (!hasRooms) {
    return (
      <Page title="הדמיה תלת ממדית" intro="כאן רואים את החדרים כפי שייראו, עם ריצוף, צבע, אור ורהיטים.">
        <Empty>עדיין אין חדרים להציג. הוסיפו חדר עם מידות ב<a href="#/rooms">מסך החדרים</a>, או העלו שם תוכנית של הבית.</Empty>
      </Page>
    );
  }

  const nudge = (action: Nudge) => viewerRef.current?.nudge(action);
  const save = async () => {
    const blob = await viewerRef.current?.snapshot();
    if (!blob) {
      notify('לא הצלחנו לשמור את התמונה. נסו שוב.', 'error');
      return;
    }
    const name = single ? built.specs[0].name : 'כל הבית';
    download(`הדמיה - ${name}.png`, new Uint8Array(await blob.arrayBuffer()), 'image/png');
    notify('התמונה נשמרה.');
  };
  const room = single ? project.rooms.find((r) => r.id === built.specs[0].id) : undefined;
  const inside = activeMode === 'inside';

  return (
    <Page title="הדמיה תלת ממדית" intro="כך ייראו החדרים לפי המידות, הפתחים והרהיטים שהזנתם. בחרו חדר כדי לסדר בו רהיטים, להוסיף מוצרים ולבדוק שהכול נפתח ושיש מעבר.">
      <div className="card">
        <div className="grid wide">
          <SelectField
            label="מה להציג"
            value={selected}
            onChange={(v) => go(v === ALL ? 'view3d' : `view3d/${v}`)}
            options={[...(project.rooms.length > 1 ? [{ value: ALL, label: 'כל הבית' }] : []), ...project.rooms.map((r) => ({ value: r.id, label: r.name }))]}
          />
          <SelectField label="שעה ביום" value={day} onChange={(v) => setDay(v as DayTime)} options={DAY_OPTIONS} />
        </div>
        <div className="row" role="group" aria-label="זווית המבט" style={{ marginTop: 12 }}>
          <button type="button" className="btn" aria-pressed={!inside} onClick={() => setMode('orbit')}>מבט מלמעלה</button>
          <button type="button" className="btn" aria-pressed={inside} disabled={!single} onClick={() => setMode('inside')}>מבט מבפנים</button>
          {!single && <span className="muted">מבט מבפנים זמין כשבוחרים חדר אחד.</span>}
        </div>
      </div>

      {failed ? (
        <p className="alert warning" role="alert">הדפדפן הזה לא מצליח להציג תלת ממד (WebGL כבוי או לא נתמך). התיאור שלמטה מסכם את מה שהיה מוצג.</p>
      ) : (
        <>
          <div className="view3d-stage" ref={stageRef} data-testid="view3d-stage" data-ready={ready ? 'true' : 'false'}>
            <canvas ref={canvasRef} role="img" aria-label={`הדמיה תלת ממדית. ${built.text.join(' ')}`} data-testid="view3d-canvas" />
            {!ready && <p className="view3d-wait" role="status">מכינים את ההדמיה...</p>}
          </div>
          <div className="row view3d-controls" role="group" aria-label="שליטה בהדמיה">
            <button type="button" className="btn" onClick={() => nudge('left')}>{inside ? 'להסתובב שמאלה' : 'סיבוב שמאלה'}</button>
            <button type="button" className="btn" onClick={() => nudge('right')}>{inside ? 'להסתובב ימינה' : 'סיבוב ימינה'}</button>
            <button type="button" className="btn" onClick={() => nudge('in')}>{inside ? 'צעד קדימה' : 'התקרבות'}</button>
            <button type="button" className="btn" onClick={() => nudge('out')}>{inside ? 'צעד אחורה' : 'התרחקות'}</button>
            <button type="button" className="btn btn-primary" onClick={() => void save()}>שמירת תמונה</button>
          </div>
        </>
      )}

      {built.warnings.map((w) => <p key={w} className="alert info">{w}</p>)}
      {room && built.details[0] && <RoomDesigner key={room.id} detail={built.details[0]} />}
      {!room && (
        <div className="card" data-testid="house-check">
          <h2>בדיקת הסידור בכל הבית</h2>
          {built.details.map((d) => (
            <div key={d.room.id} className="sub">
              <h3>{d.room.name}</h3>
              <p>{issueSummary(d.issues)} <a href={`#/view3d/${d.room.id}`}>לסידור החדר</a></p>
              <IssueList issues={d.issues.filter((i) => i.level !== 'info')} />
            </div>
          ))}
        </div>
      )}
      {room && <Finishes room={room} />}

      <div className="card" data-testid="view3d-summary">
        <h2>מה מוצג</h2>
        <ul>
          {built.text.map((t) => <li key={t}>{t}</li>)}
        </ul>
        <p className="muted">
          ההדמיה מחושבת במכשיר שלכם מהנתונים שהזנתם. היא נותנת תחושה של גודל, אור וצבע, ואינה תחליף להדמיה של מעצב: עד שתזיזו אותם, מיקום הפתחים והרהיטים מוצע אוטומטית, והגוונים על המסך שונים מעט מהצבע האמיתי.
        </p>
      </div>
    </Page>
  );
}
