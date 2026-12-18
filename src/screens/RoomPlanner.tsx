import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Issue } from '../lib/layoutCheck';
import { doorSwing, snapItem, snapOpening, wallPoint, type PlacedItem, type PlacedOpening, type RoomBox, type WallId } from '../lib/scene3d';

export type Selection = { type: 'item' | 'opening'; id: string } | null;

interface Props {
  box: RoomBox;
  openings: PlacedOpening[];
  items: PlacedItem[];
  issues: Issue[];
  selection: Selection;
  activeIssue: string | null;
  drawing: boolean;
  onSelect: (sel: Selection) => void;
  onMoveItem: (id: string, cx: number, cz: number) => void;
  onMoveOpening: (id: string, wall: WallId, start: number) => void;
  onRotate: (id: string) => void;
  onRemove: (id: string) => void;
  onDraw: (cx: number, cz: number, spanX: number, spanZ: number) => void;
}

type Draft =
  | { type: 'item'; id: string; cx: number; cz: number; dx: number; dz: number; moved: boolean }
  | { type: 'opening'; id: string; wall: WallId; start: number; moved: boolean }
  | { type: 'draw'; x0: number; z0: number; x1: number; z1: number };

const PAD = 0.5;
const LEVEL_COLOR = { error: '#b3261e', warning: '#b96a00', info: '#2a6bb0' } as const;
const deg = (rad: number) => (rad * 180) / Math.PI;
const fmt = (v: number) => String(Math.round(v * 100) / 100);

/** תוכנית החדר במבט על: גוררים רהיטים ופתחים, ורואים את האזורים הבעייתיים. */
export function RoomPlanner(props: Props) {
  const { box, openings, items, issues, selection } = props;
  const svg = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const vbW = box.w + 2 * PAD;
  const vbH = box.l + 2 * PAD;

  const toMeters = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * vbW - PAD, z: ((e.clientY - r.top) / r.height) * vbH - PAD };
  };
  const itemAt = (it: PlacedItem) => (draft?.type === 'item' && draft.id === it.id ? { ...it, cx: draft.cx, cz: draft.cz } : it);
  const openingAt = (o: PlacedOpening) => (draft?.type === 'opening' && draft.id === o.id ? { ...o, wall: draft.wall, start: draft.start } : o);

  const startItem = (e: ReactPointerEvent, it: PlacedItem) => {
    if (props.drawing) return;
    e.stopPropagation();
    const p = toMeters(e);
    svg.current!.setPointerCapture(e.pointerId);
    props.onSelect({ type: 'item', id: it.id });
    setDraft({ type: 'item', id: it.id, cx: it.cx, cz: it.cz, dx: p.x - it.cx, dz: p.z - it.cz, moved: false });
  };
  const startOpening = (e: ReactPointerEvent, o: PlacedOpening) => {
    if (props.drawing) return;
    e.stopPropagation();
    svg.current!.setPointerCapture(e.pointerId);
    props.onSelect({ type: 'opening', id: o.id });
    setDraft({ type: 'opening', id: o.id, wall: o.wall, start: o.start, moved: false });
  };
  const onDown = (e: ReactPointerEvent) => {
    if (!props.drawing) {
      props.onSelect(null);
      return;
    }
    e.preventDefault();
    const p = toMeters(e);
    svg.current!.setPointerCapture(e.pointerId);
    setDraft({ type: 'draw', x0: p.x, z0: p.z, x1: p.x, z1: p.z });
  };
  const onMove = (e: ReactPointerEvent) => {
    if (!draft) return;
    const p = toMeters(e);
    if (draft.type === 'item') {
      const it = items.find((i) => i.id === draft.id);
      if (!it) return;
      setDraft({ ...draft, ...snapItem(box, it, p.x - draft.dx, p.z - draft.dz), moved: true });
    } else if (draft.type === 'opening') {
      const o = openings.find((x) => x.id === draft.id);
      if (!o) return;
      setDraft({ ...draft, ...snapOpening(box, p.x, p.z, o.width), moved: true });
    } else {
      const clampX = Math.min(Math.max(p.x, 0), box.w);
      const clampZ = Math.min(Math.max(p.z, 0), box.l);
      setDraft({ ...draft, x1: clampX, z1: clampZ });
    }
  };
  const onUp = () => {
    if (!draft) return;
    if (draft.type === 'item' && draft.moved) props.onMoveItem(draft.id, draft.cx, draft.cz);
    if (draft.type === 'opening' && draft.moved) props.onMoveOpening(draft.id, draft.wall, draft.start);
    if (draft.type === 'draw') {
      const x0 = Math.min(Math.max(Math.min(draft.x0, draft.x1), 0), box.w);
      const z0 = Math.min(Math.max(Math.min(draft.z0, draft.z1), 0), box.l);
      const spanX = Math.round((Math.max(draft.x0, draft.x1) - x0) * 20) / 20;
      const spanZ = Math.round((Math.max(draft.z0, draft.z1) - z0) * 20) / 20;
      if (spanX >= 0.2 && spanZ >= 0.2) props.onDraw(x0 + spanX / 2, z0 + spanZ / 2, spanX, spanZ);
    }
    setDraft(null);
  };

  const onItemKey = (e: KeyboardEvent, it: PlacedItem) => {
    const step = e.shiftKey ? 0.25 : 0.05;
    const move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (move[e.key]) {
      e.preventDefault();
      // בלי הצמדה לקיר, כדי שצעד קטן ליד קיר לא יוחזר אחורה
      const next = snapItem(box, it, it.cx + move[e.key][0], it.cz + move[e.key][1], 0.001);
      props.onMoveItem(it.id, next.cx, next.cz);
    } else if (e.key === 'r' || e.key === 'R' || e.key === 'ר') {
      e.preventDefault();
      props.onRotate(it.id);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      props.onRemove(it.id);
    }
  };
  const onOpeningKey = (e: KeyboardEvent, o: PlacedOpening) => {
    const alongX = o.wall === 'n' || o.wall === 's';
    const dir = alongX ? (e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0) : e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    const len = alongX ? box.w : box.l;
    const start = Math.min(Math.max(0, o.start + dir * (e.shiftKey ? 0.25 : 0.05)), Math.max(0, len - o.width));
    props.onMoveOpening(o.id, o.wall, Math.round(start * 100) / 100);
  };

  const flagged = new Map<string, Issue['level']>();
  for (const issue of [...issues].reverse()) if (issue.level !== 'info') for (const id of issue.itemIds) flagged.set(id, issue.level);
  const shown = issues.filter((i) => (props.activeIssue ? i.id === props.activeIssue : i.level !== 'info'));
  const pts = (list: { x: number; z: number }[]) => list.map((p) => `${p.x},${p.z}`).join(' ');

  return (
    <div className="planner" dir="ltr" style={{ aspectRatio: `${vbW} / ${vbH}`, maxWidth: `calc(72vh * ${vbW / vbH})` }} data-testid="planner">
      <svg
        ref={svg}
        viewBox={`${-PAD} ${-PAD} ${vbW} ${vbH}`}
        className={props.drawing ? 'drawing' : ''}
        role="group"
        aria-label="תוכנית החדר במבט על"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <defs>
          <pattern id="planner-grid" width="0.5" height="0.5" patternUnits="userSpaceOnUse">
            <path d="M0.5 0H0V0.5" fill="none" stroke="#d6dedb" strokeWidth="0.01" />
          </pattern>
        </defs>
        <rect x={-0.06} y={-0.06} width={box.w + 0.12} height={box.l + 0.12} fill="#fbfbf8" stroke="#3b4541" strokeWidth={0.12} />
        <rect x={0} y={0} width={box.w} height={box.l} fill="url(#planner-grid)" />

        {shown.flatMap((issue) => issue.zones.map((z, i) => z.shape === 'poly'
          ? <polygon key={`${issue.id}-${i}`} points={pts(z.points)} fill={LEVEL_COLOR[issue.level]} fillOpacity={0.2} stroke={LEVEL_COLOR[issue.level]} strokeWidth={0.02} strokeDasharray="0.08 0.05" pointerEvents="none" data-testid="planner-zone" />
          : <circle key={`${issue.id}-${i}`} cx={z.x} cy={z.z} r={z.r} fill={LEVEL_COLOR[issue.level]} fillOpacity={0.3} stroke={LEVEL_COLOR[issue.level]} strokeWidth={0.03} pointerEvents="none" data-testid="planner-zone" />))}

        {items.map(itemAt).map((it) => {
          const isSelected = selection?.type === 'item' && selection.id === it.id;
          const level = flagged.get(it.id);
          return (
            <g
              key={it.id}
              transform={`translate(${it.cx} ${it.cz}) rotate(${-deg(it.rot)})`}
              className={`planner-item ${isSelected ? 'selected' : ''}`}
              tabIndex={0}
              role="button"
              aria-label={`${it.name}: ${fmt(it.w)} על ${fmt(it.d)} מטר${level ? '. יש בעיה בסידור' : ''}. חצים להזזה, R לסיבוב, Delete להסרה`}
              aria-pressed={isSelected}
              data-testid="planner-item"
              data-name={it.name}
              onPointerDown={(e) => startItem(e, it)}
              onFocus={() => props.onSelect({ type: 'item', id: it.id })}
              onKeyDown={(e) => onItemKey(e, it)}
            >
              <rect
                x={-it.w / 2} y={-it.d / 2} width={it.w} height={it.d} rx={Math.min(0.04, it.w / 4, it.d / 4)}
                fill={it.color ?? (it.kind === 'rug' ? '#e6dfd0' : '#dbe5e1')} fillOpacity={it.kind === 'rug' ? 0.6 : 0.95}
                stroke={isSelected ? '#0b57d0' : level ? LEVEL_COLOR[level] : '#55635d'} strokeWidth={isSelected || level ? 0.05 : 0.025}
              />
              {/* פס שמסמן את החזית */}
              {it.kind !== 'rug' && it.kind !== 'table' && it.kind !== 'plant' && <line x1={-it.w / 2 + 0.05} y1={it.d / 2 - 0.04} x2={it.w / 2 - 0.05} y2={it.d / 2 - 0.04} stroke="#17231f" strokeWidth={0.04} strokeLinecap="round" />}
            </g>
          );
        })}

        {openings.map(openingAt).map((o) => {
          const a = wallPoint(box, o.wall, o.start, 0);
          const b = wallPoint(box, o.wall, o.start + o.width, 0);
          const isSelected = selection?.type === 'opening' && selection.id === o.id;
          const isDoor = o.kind === 'door';
          const label = `${isDoor ? 'דלת' : 'חלון'} ברוחב ${fmt(o.width)} מטר. חצים להזזה לאורך הקיר`;
          const hingeT = o.hinge === 'start' ? o.start : o.start + o.width;
          const hinge = wallPoint(box, o.wall, hingeT, 0);
          const leaf = wallPoint(box, o.wall, hingeT, o.swing === 'in' ? o.width : -Math.min(o.width, PAD - 0.08));
          return (
            <g key={o.id} className={`planner-opening ${isSelected ? 'selected' : ''}`} tabIndex={0} role="button" aria-label={label} aria-pressed={isSelected} data-testid="planner-opening" onPointerDown={(e) => startOpening(e, o)} onFocus={() => props.onSelect({ type: 'opening', id: o.id })} onKeyDown={(e) => onOpeningKey(e, o)}>
              <line x1={a.x} y1={a.z} x2={b.x} y2={b.z} stroke="transparent" strokeWidth={0.45} />
              <line x1={a.x} y1={a.z} x2={b.x} y2={b.z} stroke={isDoor ? '#fbfbf8' : '#8ec1e8'} strokeWidth={0.13} />
              {!isDoor && <line x1={a.x} y1={a.z} x2={b.x} y2={b.z} stroke="#1f5d94" strokeWidth={0.03} />}
              {isDoor && <line x1={hinge.x} y1={hinge.z} x2={leaf.x} y2={leaf.z} stroke="#7a5236" strokeWidth={0.05} strokeLinecap="round" />}
              {isDoor && o.swing === 'in' && <polyline points={pts(doorSwing(box, o).slice(1))} fill="none" stroke="#7a5236" strokeWidth={0.015} strokeDasharray="0.06 0.05" />}
              {isSelected && <line x1={a.x} y1={a.z} x2={b.x} y2={b.z} stroke="#0b57d0" strokeWidth={0.05} strokeLinecap="round" />}
            </g>
          );
        })}

        {draft?.type === 'draw' && (
          <rect x={Math.min(draft.x0, draft.x1)} y={Math.min(draft.z0, draft.z1)} width={Math.abs(draft.x1 - draft.x0)} height={Math.abs(draft.z1 - draft.z0)} fill="#0b57d0" fillOpacity={0.15} stroke="#0b57d0" strokeWidth={0.03} pointerEvents="none" />
        )}
      </svg>
      {items.map(itemAt).map((it) => (
        <span key={it.id} className="planner-label" dir="rtl" style={{ left: `${((it.cx + PAD) / vbW) * 100}%`, top: `${((it.cz + PAD) / vbH) * 100}%` }}>{it.name}</span>
      ))}
      <span className="planner-dim" style={{ left: '50%', top: 0 }} dir="rtl">{fmt(box.w)} מ'</span>
      <span className="planner-dim side" style={{ left: 0, top: '50%' }} dir="rtl">{fmt(box.l)} מ'</span>
    </div>
  );
}
