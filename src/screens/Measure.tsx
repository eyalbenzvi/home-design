import { useEffect, useRef, useState } from 'react';
import { formatNum, measureFromPixels, pixelDistance, REFERENCE_CARDS, type Point, type ReferenceKind } from '../lib/calc';
import { newId } from '../lib/schema';
import { update, useProject } from '../store/store';
import { Empty, FileButton, notify, NumField, Page, SelectField, TextField } from '../ui/ui';

const STEPS = [
  'סמנו קצה אחד של כרטיס הייחוס',
  'סמנו את הקצה השני של כרטיס הייחוס',
  'סמנו קצה אחד של מה שרוצים למדוד',
  'סמנו את הקצה השני של מה שרוצים למדוד',
];

function saveMeasurement(label: string, meters: number, method: 'camera' | 'manual', reference: string, target: string) {
  const [roomId, dim] = target.split(':');
  update((p) => ({
    ...p,
    measurements: [...p.measurements, { id: newId('meas'), label: label.trim() || 'מדידה', meters, method, reference, roomId: roomId || null, createdAt: new Date().toISOString() }],
    rooms: dim ? p.rooms.map((r) => (r.id === roomId ? { ...r, [dim]: meters } : r)) : p.rooms,
  }));
  notify(dim ? 'המדידה נשמרה והחדר עודכן.' : 'המדידה נשמרה.');
}

function TargetSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const rooms = useProject().rooms;
  const options = [{ value: '', label: 'מדידה כללית (לא לעדכן חדר)' }];
  for (const r of rooms) {
    options.push({ value: `${r.id}:width`, label: `רוחב של ${r.name}` }, { value: `${r.id}:length`, label: `אורך של ${r.name}` });
  }
  return <SelectField label="לאן לשמור?" value={value} onChange={onChange} options={options} />;
}

function CameraMeasure() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [reference, setReference] = useState<ReferenceKind>('credit');
  const [image, setImage] = useState<ImageBitmap | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [live, setLive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [label, setLabel] = useState('');
  const [target, setTarget] = useState('');
  const hasCamera = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

  const stop = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setLive(false);
  };
  useEffect(() => stop, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(image, 0, 0);
    const r = Math.max(6, image.width / 120);
    ctx.lineWidth = Math.max(3, image.width / 300);
    ctx.font = `bold ${r * 3}px sans-serif`;
    points.forEach((p, i) => {
      const color = i < 2 ? '#ffd23f' : '#3ff0ff';
      ctx.fillStyle = color;
      ctx.strokeStyle = '#000';
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (i % 2 === 1) {
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(points[i - 1].x, points[i - 1].y);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
    });
  }, [image, points]);

  const startCamera = async () => {
    setCameraError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      streamRef.current = stream;
      setLive(true);
      setImage(null);
      setPoints([]);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      });
    } catch {
      setCameraError('אין גישה למצלמה. אפשר לבחור תמונה קיימת, או להזין את המידה ידנית למטה.');
    }
  };

  const capture = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const bitmap = await createImageBitmap(video);
    stop();
    setImage(bitmap);
    setPoints([]);
  };

  const loadImage = async (file: File) => {
    try {
      stop();
      setImage(await createImageBitmap(file));
      setPoints([]);
      setCameraError('');
    } catch {
      setCameraError('אי אפשר לפתוח את התמונה. נסו תמונה אחרת (JPG או PNG), או הזינו ידנית.');
    }
  };

  const onCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (points.length >= 4 || !image) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setPoints([...points, { x: ((e.clientX - rect.left) / rect.width) * image.width, y: ((e.clientY - rect.top) / rect.height) * image.height }]);
  };

  const result = points.length === 4
    ? measureFromPixels(pixelDistance(points[0], points[1]), pixelDistance(points[2], points[3]), REFERENCE_CARDS[reference].mm)
    : null;

  return (
    <div className="card">
      <h2>מדידה מתמונה</h2>
      <ol style={{ paddingInlineStart: 22, margin: '0 0 12px' }}>
        <li>הניחו כרטיס ייחוס צמוד למה שמודדים, באותו מישור.</li>
        <li>צלמו ישר מלפנים, לא בזווית.</li>
        <li>סמנו את שני קצוות הכרטיס, ואז את שני קצוות מה שמודדים.</li>
      </ol>
      <div className="grid wide">
        <SelectField
          label="כרטיס ייחוס"
          value={reference}
          onChange={(v) => setReference(v as ReferenceKind)}
          options={Object.entries(REFERENCE_CARDS).map(([value, c]) => ({ value, label: c.label }))}
        />
        <div className="row">
          {hasCamera && !live && <button type="button" className="btn btn-primary" onClick={() => void startCamera()}>פתיחת המצלמה</button>}
          {live && <button type="button" className="btn btn-primary" onClick={() => void capture()}>צילום</button>}
          <FileButton label="בחירת תמונה" accept="image/*" testId="measure-image" onFile={(_, __, file) => void loadImage(file)} />
        </div>
      </div>
      {!hasCamera && <p className="alert info" style={{ marginTop: 10 }}>במכשיר הזה אין מצלמה זמינה. אפשר לבחור תמונה או להזין ידנית.</p>}
      {cameraError && <p className="alert warning" role="alert" style={{ marginTop: 10 }}>{cameraError}</p>}
      {live && (
        <div className="canvas-wrap" style={{ marginTop: 12 }}>
          <video ref={videoRef} playsInline muted aria-label="תצוגת המצלמה" />
        </div>
      )}
      {image && (
        <div style={{ marginTop: 12 }}>
          <p role="status" aria-live="polite"><strong>{points.length < 4 ? `שלב ${points.length + 1} מתוך 4: ${STEPS[points.length]}` : 'הסימון הושלם.'}</strong></p>
          <div className="canvas-wrap">
            <canvas ref={canvasRef} onClick={onCanvasClick} role="img" aria-label="התמונה למדידה. לחיצה מסמנת נקודה." data-testid="measure-canvas" />
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <button type="button" className="btn" disabled={points.length === 0} onClick={() => setPoints(points.slice(0, -1))}>ביטול הנקודה האחרונה</button>
            <button type="button" className="btn" disabled={points.length === 0} onClick={() => setPoints([])}>סימון מחדש</button>
          </div>
        </div>
      )}
      {result && (
        <div style={{ marginTop: 14 }}>
          <p className="result" data-testid="measure-result">{formatNum(result.meters, 3)} מטר</p>
          <p className="alert info">זו הערכה. הדיוק המשוער: פלוס מינוס {formatNum(result.errorMeters * 100, 1)} ס"מ. צילום בזווית או כרטיס שלא נמצא באותו מישור מגדילים את הטעות. לפני הזמנה של משהו יקר, מדדו גם עם מטר.</p>
          <div className="grid wide">
            <TextField label="מה מדדתם?" value={label} onChange={setLabel} placeholder="למשל: רוחב הקיר בסלון" />
            <TargetSelect value={target} onChange={setTarget} />
            <button type="button" className="btn btn-primary" onClick={() => { saveMeasurement(label, result.meters, 'camera', REFERENCE_CARDS[reference].label, target); setPoints([]); setLabel(''); }}>שמירת המדידה</button>
          </div>
        </div>
      )}
    </div>
  );
}

function ManualMeasure() {
  const [label, setLabel] = useState('');
  const [meters, setMeters] = useState<number | null>(null);
  const [target, setTarget] = useState('');
  return (
    <div className="card">
      <h2>הזנה ידנית</h2>
      <p className="muted">מדדתם עם מטר? הזינו כאן.</p>
      <div className="grid wide">
        <TextField label="מה מדדתם?" value={label} onChange={setLabel} />
        <NumField label="המידה" suffix="מטר" value={meters} onChange={setMeters} />
        <TargetSelect value={target} onChange={setTarget} />
        <button type="button" className="btn btn-primary" disabled={!meters || meters <= 0} onClick={() => { saveMeasurement(label, meters ?? 0, 'manual', '', target); setLabel(''); setMeters(null); }}>שמירה</button>
      </div>
    </div>
  );
}

export function Measure() {
  const project = useProject();
  const roomName = new Map(project.rooms.map((r) => [r.id, r.name]));
  return (
    <Page title="מדידה" intro="מדידה מהירה בעזרת המצלמה וכרטיס ייחוס, או הזנה ידנית.">
      <CameraMeasure />
      <ManualMeasure />
      <h2>מדידות שמורות</h2>
      {project.measurements.length === 0 ? <Empty>עדיין אין מדידות.</Empty> : (
        <ul className="card" data-testid="measurements">
          {project.measurements.map((m) => (
            <li key={m.id} className="shop-item">
              <span className="grow"><strong>{m.label}</strong>: {formatNum(m.meters, 3)} מטר{m.roomId && roomName.get(m.roomId) ? ` (${roomName.get(m.roomId)})` : ''}</span>
              <span className="chip">{m.method === 'camera' ? 'מצלמה' : 'ידני'}</span>
              <button type="button" className="btn btn-danger" aria-label={`מחיקה: המדידה ${m.label}`} onClick={() => update((p) => ({ ...p, measurements: p.measurements.filter((x) => x.id !== m.id) }))}>מחיקה</button>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
