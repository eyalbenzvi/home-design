/**
 * מנוע ההדמיה: בונה סצנה תלת ממדית מפריסת החדרים ומצייר אותה בזמן אמת.
 * חומרים פיזיקליים, תאורת סביבה, שמש עם צללים דרך החלונות ומנורת תקרה.
 * הציור מתבצע רק כשמשהו משתנה, כדי לא לבזבז סוללה.
 */
import {
  ACESFilmicToneMapping, BackSide, BoxGeometry, BufferGeometry, CanvasTexture, CircleGeometry, Color, CylinderGeometry, DirectionalLight,
  DoubleSide, ExtrudeGeometry, Float32BufferAttribute, Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, Path, PCFShadowMap,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, PointLight, RectAreaLight, Scene, Shape, ShapeGeometry, SRGBColorSpace, Vector3, WebGLRenderer,
  type Material, type Object3D,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { wallLength, wallPanels, WALL_IDS, type FloorKind, type PlacedItem, type PlacedOpening, type RoomBox, type WallId } from '../lib/scene3d';
import { buildFurniture, disposeFurnitureMaterials } from './furniture';
import { blobShadeMap, disposeTextures, edgeShadeMap, floorMaps, grassMaps, plasterMaps, woodMaps } from './textures';

export interface RoomSpec {
  id: string; name: string;
  /** פינת החלל הפנימי בעולם */ x: number; z: number;
  box: RoomBox; openings: PlacedOpening[]; items: PlacedItem[];
  floor: FloorKind; wallColor: string; /** עובי הקיר שנבנה כלפי חוץ */ wallT: number;
  /** אזורים בעייתיים בסידור, לסימון על הרצפה */ zones?: { points: [number, number][]; level: 'error' | 'warning' }[];
}
export type ViewMode = 'orbit' | 'inside';
export type DayTime = 'morning' | 'noon' | 'evening' | 'night';
export type Nudge = 'left' | 'right' | 'in' | 'out';

interface DayLook {
  /** גובה השמש במעלות */ elevation: number;
  /** סטייה במעלות מהכיוון שמול החלון הגדול, כדי שכתם האור ייפול באלכסון */ turn: number;
  /** כיוון השמש כשאין חלון להתייחס אליו: x מזרח, z דרום */ fallback: [number, number];
  sunColor: string; sunPower: number; skyTop: string; skyBottom: string; env: number; lamp: number; hemi: number;
  /** אור השמיים שנכנס מכל חלון */ window: number; windowColor: string;
}
const DAY: Record<DayTime, DayLook> = {
  morning: { elevation: 27, turn: 30, fallback: [1, 0.4], sunColor: '#ffd9ae', sunPower: 4.2, skyTop: '#8fb9e6', skyBottom: '#f3e3cf', env: 0.3, lamp: 0, hemi: 0.4, window: 5, windowColor: '#fff1dc' },
  noon: { elevation: 50, turn: 14, fallback: [-0.2, 1], sunColor: '#fff4e2', sunPower: 4.6, skyTop: '#5f9fe0', skyBottom: '#d9e9f7', env: 0.34, lamp: 0, hemi: 0.42, window: 6, windowColor: '#eef4ff' },
  evening: { elevation: 15, turn: -32, fallback: [-1, 0.3], sunColor: '#ff9650', sunPower: 3.4, skyTop: '#4e6a9c', skyBottom: '#f6b27a', env: 0.2, lamp: 5, hemi: 0.22, window: 3.5, windowColor: '#ffc89a' },
  night: { elevation: 60, turn: 0, fallback: [-0.4, -0.6], sunColor: '#9db4e0', sunPower: 0.1, skyTop: '#070b16', skyBottom: '#1a2236', env: 0.05, lamp: 13, hemi: 0.1, window: 0.15, windowColor: '#8fa6d8' },
};

type Point = [number, number, number];
/** מרובע שטוח עם מיפוי שבו הצלע a-b היא v=0. משמש להצללות הרכות. */
function quad(a: Point, b: Point, c: Point, d: Point): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute([...a, ...b, ...c, ...d], 3));
  g.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

interface WallParts { roomId: string; point: Vector3; normal: Vector3; hideMaterials: Material[]; extras: Object3D[] }
interface CeilingParts { y: number; material: Material; extras: Object3D[] }

const MAX_WINDOW_LIGHTS = 6;
const WALL_NORMAL: Record<WallId, [number, number]> = { n: [0, -1], s: [0, 1], w: [-1, 0], e: [1, 0] };

function scaleUv(geometry: BufferGeometry, sx: number, sy: number) {
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * sx, uv.getY(i) * sy);
  uv.needsUpdate = true;
}

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2'));
  } catch {
    return false;
  }
}

export class Viewer {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(40, 1, 0.05, 400);
  private controls: OrbitControls;
  private content = new Group();
  private sun = new DirectionalLight('#ffffff', 3);
  private hemi = new HemisphereLight('#ffffff', '#efe9df', 0.9);
  private shade: MeshBasicMaterial;
  private zoneMaterials = {
    error: new MeshBasicMaterial({ color: '#d93025', transparent: true, opacity: 0.38, depthWrite: false, side: DoubleSide, toneMapped: false }),
    warning: new MeshBasicMaterial({ color: '#f29900', transparent: true, opacity: 0.34, depthWrite: false, side: DoubleSide, toneMapped: false }),
  };
  private lamps: { light: PointLight; bulb: MeshStandardMaterial }[] = [];
  private windowLights: RectAreaLight[] = [];
  private walls: WallParts[] = [];
  private ceilings: CeilingParts[] = [];
  private owned: { dispose(): void }[] = [];
  private ground: Mesh;
  private sky: CanvasTexture | null = null;
  private pmrem: PMREMGenerator;
  private rooms: RoomSpec[] = [];
  private mode: ViewMode = 'orbit';
  private day: DayTime = 'noon';
  private center = new Vector3();
  private radius = 4;
  private eye = { x: 0, z: 0, yaw: 0, pitch: -0.08, roomId: '' };
  private frame = 0;
  private drag: { x: number; y: number } | null = null;
  private signature = '';
  frames = 0;
  onFrame: (() => void) | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    // preserveDrawingBuffer: כדי ששמירת התמונה תקבל את מה שמוצג
    this.renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;

    RectAreaLightUniformsLib.init();
    this.pmrem = new PMREMGenerator(this.renderer);
    const env = new RoomEnvironment();
    this.scene.environment = this.pmrem.fromScene(env, 0.04).texture;
    env.dispose();

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.content);

    const grass = grassMaps();
    const groundGeometry = new CircleGeometry(120, 48);
    scaleUv(groundGeometry, 240 / grass.meters, 240 / grass.meters);
    this.ground = new Mesh(groundGeometry, new MeshStandardMaterial({ map: grass.map, roughness: 1 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.12;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    // הצללות רכות בפינות ומתחת לרהיטים, במקום חישוב הצללה סביבתית יקר
    this.shade = new MeshBasicMaterial({ color: '#000000', map: edgeShadeMap(), transparent: true, opacity: 0.3, depthWrite: false, side: DoubleSide, toneMapped: false });

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = false;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.06;
    this.controls.minPolarAngle = 0.05;
    this.controls.addEventListener('change', this.invalidate);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('webglcontextrestored', this.invalidate);
    this.applyDay();
  }

  // ---- בניית הסצנה ----

  setRooms(rooms: RoomSpec[]): void {
    const signature = rooms.map((r) => `${r.id}:${r.x}:${r.z}:${r.box.w}:${r.box.l}:${r.box.h}`).join('|');
    // פתח שהוזז יכול לשנות את נקודת העמידה, אבל לא מאפסים בגללו את המצלמה
    const sameShape = signature === this.signature;
    this.signature = signature;
    this.rooms = rooms;
    this.clearContent();
    for (const room of rooms) this.content.add(this.buildRoom(room, rooms.length === 1));

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, maxH = 2.4;
    for (const r of rooms) {
      minX = Math.min(minX, r.x); maxX = Math.max(maxX, r.x + r.box.w);
      minZ = Math.min(minZ, r.z); maxZ = Math.max(maxZ, r.z + r.box.l);
      maxH = Math.max(maxH, r.box.h);
    }
    if (!rooms.length) minX = maxX = minZ = maxZ = 0;
    this.center.set((minX + maxX) / 2, maxH * 0.3, (minZ + maxZ) / 2);
    this.radius = Math.max(2, Math.hypot(maxX - minX, maxZ - minZ, maxH) / 2);
    this.ground.position.set(this.center.x, -0.12, this.center.z);
    this.applyDay();
    if (!sameShape) {
      if (this.mode === 'inside' && rooms.length !== 1) this.mode = 'orbit';
      this.resetCamera();
    }
    this.invalidate();
  }

  private track<T extends { dispose(): void }>(thing: T): T {
    this.owned.push(thing);
    return thing;
  }

  private clearContent(): void {
    this.content.traverse((o) => {
      if (o instanceof Mesh) (o.geometry as BufferGeometry).dispose();
    });
    this.content.clear();
    for (const o of this.owned) o.dispose();
    for (const l of this.lamps) l.light.dispose();
    this.owned = [];
    this.walls = [];
    this.ceilings = [];
    this.lamps = [];
    this.windowLights = [];
  }

  private buildRoom(room: RoomSpec, shadowLamp: boolean): Group {
    const { box, wallT: T } = room;
    const group = new Group();
    group.position.set(room.x, 0, room.z);
    group.name = `room:${room.id}`;
    const plaster = plasterMaps();
    const mesh = (geometry: BufferGeometry, material: Material | Material[], x: number, y: number, z: number, parent: Object3D = group) => {
      const m = new Mesh(geometry, material);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    // רצפה
    const floor = floorMaps(room.floor);
    const floorGeometry = new PlaneGeometry(box.w, box.l);
    scaleUv(floorGeometry, box.w / floor.meters, box.l / floor.meters);
    const floorMaterial = this.track(new MeshStandardMaterial({ map: floor.map, bumpMap: floor.bumpMap, bumpScale: floor.bumpScale, roughness: floor.roughness, envMapIntensity: 0.9 }));
    const floorMesh = mesh(floorGeometry, floorMaterial, box.w / 2, 0, box.l / 2);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.castShadow = false;
    const outer = this.track(new MeshStandardMaterial({ color: '#e9e6df', map: plaster.map, roughness: 0.95 }));
    mesh(new BoxGeometry(box.w + 2 * T, 0.12, box.l + 2 * T), outer, box.w / 2, -0.061, box.l / 2);

    // תקרה: מוסתרת כשמסתכלים מלמעלה, אבל ממשיכה להטיל צל כדי שהשמש תיכנס רק מהחלונות
    const ceilingMaterial = this.track(new MeshStandardMaterial({ color: '#f7f6f2', roughness: 0.95 }));
    mesh(new BoxGeometry(box.w + 2 * T, 0.1, box.l + 2 * T), ceilingMaterial, box.w / 2, box.h + 0.05, box.l / 2);
    const bulb = this.track(new MeshStandardMaterial({ color: '#fffaf0', emissive: '#ffe9c4', emissiveIntensity: 0, roughness: 0.4 }));
    const fixture = mesh(new CylinderGeometry(0.2, 0.2, 0.05, 32), bulb, box.w / 2, box.h - 0.025, box.l / 2);
    fixture.castShadow = false;
    // מנורת תקרה: אור לכל הכיוונים, מעט מתחת לתקרה כדי שגם היא תואר
    const light = new PointLight('#ffe2b8', 0, Math.max(box.w, box.l, box.h) * 3, 1.7);
    light.position.set(box.w / 2, box.h - 0.4, box.l / 2);
    light.castShadow = shadowLamp;
    if (shadowLamp) {
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.bias = -0.004;
      light.shadow.normalBias = 0.05;
      light.shadow.radius = 4;
    }
    group.add(light);
    this.lamps.push({ light, bulb });
    this.ceilings.push({ y: box.h, material: ceilingMaterial, extras: [fixture] });

    // קירות
    const white = this.track(new MeshStandardMaterial({ color: '#f5f4f0', roughness: 0.45 }));
    const glass = this.track(new MeshStandardMaterial({ color: '#cfe6f2', roughness: 0.04, metalness: 0, transparent: true, opacity: 0.16, envMapIntensity: 1.6 }));
    const doorWood = woodMaps('oak');
    const doorMaterial = this.track(new MeshStandardMaterial({ map: doorWood.map, roughness: 0.5 }));
    const handle = this.track(new MeshStandardMaterial({ color: '#b8bcc0', roughness: 0.25, metalness: 0.9 }));

    const blob = this.track(new MeshBasicMaterial({ color: '#000000', map: blobShadeMap(), transparent: true, opacity: 0.42, depthWrite: false, toneMapped: false }));
    const WALL_FRAME: Record<WallId, { angle: number; ox: number; oz: number; mirror: boolean }> = {
      s: { angle: 0, ox: 0, oz: box.l, mirror: false },
      n: { angle: Math.PI, ox: box.w, oz: 0, mirror: true },
      e: { angle: Math.PI / 2, ox: box.w, oz: box.l, mirror: true },
      w: { angle: -Math.PI / 2, ox: 0, oz: 0, mirror: false },
    };

    for (const wall of WALL_IDS) {
      const len = wallLength(box, wall);
      const alongX = wall === 'n' || wall === 's';
      const [nx, nz] = WALL_NORMAL[wall];
      const paint = this.track(new MeshStandardMaterial({ color: room.wallColor, bumpMap: plaster.bumpMap, bumpScale: 0.12, roughness: 0.92, side: BackSide }));
      const shell = this.track(new MeshStandardMaterial({ color: '#e9e6df', map: plaster.map, roughness: 0.95 }));
      const extras: Object3D[] = [];
      // ממיר מיקום לאורך הקיר (t) ומרחק מהפאה הפנימית כלפי חוץ (o) למיקום בחדר
      const at = (t: number, o: number): [number, number] => {
        const base = wall === 'n' ? 0 : wall === 's' ? box.l : wall === 'w' ? 0 : box.w;
        const sign = wall === 'n' || wall === 'w' ? -1 : 1;
        return alongX ? [t, base + sign * o] : [base + sign * o, t];
      };
      const slab = (t0: number, t1: number, y0: number, y1: number, o0: number, o1: number, material: Material | Material[]) => {
        const [x, z] = at((t0 + t1) / 2, (o0 + o1) / 2);
        const tLen = t1 - t0;
        const thick = Math.abs(o1 - o0);
        const m = mesh(new BoxGeometry(alongX ? tLen : thick, y1 - y0, alongX ? thick : tLen), material, x, (y0 + y1) / 2, z);
        extras.push(m);
        return m;
      };
      const shadeQuad = (t0: number, y0: number, t1: number, y1: number, t2: number, y2: number, t3: number, y3: number, o: [number, number, number, number]) => {
        const p = (t: number, y: number, off: number): Point => {
          const [x, z] = at(t, off);
          return [x, y, z];
        };
        const m = new Mesh(quad(p(t0, y0, o[0]), p(t1, y1, o[1]), p(t2, y2, o[2]), p(t3, y3, o[3])), this.shade);
        m.renderOrder = 2;
        group.add(m);
        extras.push(m);
      };
      const mine = room.openings.filter((o) => o.wall === wall);

      // גוף הקיר: צורה אחת עם פתחים, כדי שלא יהיו תפרים בין חלקים
      const frame = WALL_FRAME[wall];
      const local = mine.map((o) => ({ ...o, s: frame.mirror ? len - o.start - o.width : o.start })).sort((a, b) => a.s - b.s);
      const outline = (a: number, b: number) => {
        const shape = new Shape();
        shape.moveTo(a, 0);
        for (const d of local.filter((o) => o.kind === 'door')) {
          shape.lineTo(d.s, 0);
          shape.lineTo(d.s, d.height);
          shape.lineTo(d.s + d.width, d.height);
          shape.lineTo(d.s + d.width, 0);
        }
        shape.lineTo(b, 0);
        shape.lineTo(b, box.h);
        shape.lineTo(a, box.h);
        shape.closePath();
        for (const w of local.filter((o) => o.kind === 'window')) {
          const hole = new Path();
          hole.moveTo(w.s, w.sill);
          hole.lineTo(w.s, w.sill + w.height);
          hole.lineTo(w.s + w.width, w.sill + w.height);
          hole.lineTo(w.s + w.width, w.sill);
          hole.closePath();
          shape.holes.push(hole);
        }
        return shape;
      };
      const wallGroup = new Group();
      wallGroup.position.set(frame.ox, 0, frame.oz);
      wallGroup.rotation.y = frame.angle;
      group.add(wallGroup);
      // הקירות n ו-s מתארכים בעובי הקיר כדי לסגור את הפינות
      const ext = alongX ? T : 0;
      const body = new ExtrudeGeometry(outline(-ext, len + ext), { depth: T - 0.002, bevelEnabled: false });
      body.translate(0, 0, 0.002);
      mesh(body, shell, 0, 0, 0, wallGroup);
      mesh(new ShapeGeometry(outline(0, len)), paint, 0, 0, 0, wallGroup).castShadow = false;

      for (const p of wallPanels(len, box.h, mine)) {
        if (p.y0 !== 0 || p.y1 < 0.1) continue;
        // פנל תחתון, ומעליו הצללה רכה
        slab(p.t0, p.t1, 0, 0.07, -0.012, 0, white).castShadow = false;
        shadeQuad(p.t0, 0.07, p.t1, 0.07, p.t1, Math.min(0.45, p.y1), p.t0, Math.min(0.45, p.y1), [-0.004, -0.004, -0.004, -0.004]);
      }
      const e = 0.004;
      shadeQuad(0, e, len, e, len, e, 0, e, [0, 0, -0.5, -0.5]);
      shadeQuad(0, box.h - e, len, box.h - e, len, box.h - e, 0, box.h - e, [0, 0, -0.4, -0.4]);
      shadeQuad(0, box.h, len, box.h, len, box.h - 0.22, 0, box.h - 0.22, [-e, -e, -e, -e]);
      shadeQuad(0, 0, 0, box.h, 0.3, box.h, 0.3, 0, [-e, -e, -e, -e]);
      shadeQuad(len, 0, len, box.h, len - 0.3, box.h, len - 0.3, 0, [-e, -e, -e, -e]);

      for (const o of mine) {
        const t0 = o.start;
        const t1 = o.start + o.width;
        const y0 = o.sill;
        const y1 = o.sill + o.height;
        const bar = 0.05;
        const mid = T / 2;
        if (o.kind === 'door') {
          slab(t0, t0 + bar, 0, y1, -0.01, T + 0.01, white);
          slab(t1 - bar, t1, 0, y1, -0.01, T + 0.01, white);
          slab(t0, t1, y1 - bar, y1, -0.01, T + 0.01, white);
          slab(t0 + bar, t1 - bar, 0.005, y1 - bar, mid - 0.02, mid + 0.02, doorMaterial);
          for (const o0 of [mid - 0.06, mid + 0.02]) {
            slab(t1 - bar - 0.16, t1 - bar - 0.04, 1.0, 1.025, o0, o0 + 0.04, handle).castShadow = false;
          }
        } else {
          slab(t0, t0 + bar, y0, y1, 0.01, T - 0.01, white);
          slab(t1 - bar, t1, y0, y1, 0.01, T - 0.01, white);
          slab(t0, t1, y0, y0 + bar, 0.01, T - 0.01, white);
          slab(t0, t1, y1 - bar, y1, 0.01, T - 0.01, white);
          const leaves = Math.max(1, Math.round(o.width / 0.9));
          for (let i = 1; i < leaves; i++) {
            const t = t0 + (o.width / leaves) * i;
            slab(t - bar / 2, t + bar / 2, y0, y1, 0.015, T - 0.015, white);
          }
          const pane = slab(t0 + bar, t1 - bar, y0 + bar, y1 - bar, mid - 0.004, mid + 0.004, glass);
          pane.castShadow = false;
          pane.receiveShadow = false;
          // אור שמיים רך שנכנס מהחלון. מוגבל במספר כדי לא להכביד על מכשירים חלשים
          if (this.windowLights.length < MAX_WINDOW_LIGHTS) {
            const area = new RectAreaLight('#ffffff', 0, o.width - 2 * bar, o.height - 2 * bar);
            const [lx, lz] = at((t0 + t1) / 2, -0.02);
            area.position.set(lx, (y0 + y1) / 2, lz);
            area.rotation.y = Math.atan2(nx, nz);
            group.add(area);
            this.windowLights.push(area);
          }
          // אדן פנימי
          slab(t0 - 0.03, t1 + 0.03, y0 - 0.025, y0, -0.05, 0.01, white);
        }
      }
      const [px, pz] = at(len / 2, 0);
      this.walls.push({ roomId: room.id, point: new Vector3(room.x + px, 0, room.z + pz), normal: new Vector3(nx, 0, nz), hideMaterials: [paint, shell], extras });
    }

    for (const item of room.items) {
      if (item.kind === 'rug') continue;
      const holder = new Group();
      holder.position.set(item.cx, 0.022, item.cz);
      holder.rotation.y = item.rot;
      const spot = new Mesh(new PlaneGeometry(item.w + 0.36, item.d + 0.36), blob);
      spot.rotation.x = -Math.PI / 2;
      spot.renderOrder = 3;
      holder.add(spot);
      group.add(holder);
    }
    for (const zone of room.zones ?? []) {
      if (zone.points.length < 3) continue;
      const shape = new Shape();
      zone.points.forEach(([x, z], i) => (i === 0 ? shape.moveTo(x, z) : shape.lineTo(x, z)));
      shape.closePath();
      const mark = new Mesh(new ShapeGeometry(shape), this.zoneMaterials[zone.level]);
      // הצורה מצוירת במישור XY ומסובבת כך ש-y שלה הופך ל-z של החדר
      mark.rotation.x = Math.PI / 2;
      mark.position.y = 0.03;
      mark.renderOrder = 4;
      group.add(mark);
    }
    for (const item of room.items) group.add(buildFurniture(item));
    return group;
  }

  // ---- תאורה ----

  setDay(day: DayTime): void {
    this.day = day;
    this.applyDay();
    this.invalidate();
  }

  /**
   * כיוון השמש. ההדמיה לא יודעת לאן הבית פונה, ולכן בחדר בודד השמש מוצבת מול החלון הגדול
   * כדי שיראו את האור נכנס. בתצוגת כל הבית הכיוון קבוע: הקיר העליון בתוכנית נחשב צפון.
   */
  private sunDirection(look: DayLook): Vector3 {
    let [x, z] = look.fallback;
    let turn = 0;
    if (this.rooms.length === 1) {
      const windows = this.rooms[0].openings.filter((o) => o.kind === 'window');
      const biggest = [...windows].sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (biggest) {
        [x, z] = WALL_NORMAL[biggest.wall];
        turn = (look.turn * Math.PI) / 180;
      }
    }
    const flat = new Vector3(x, 0, z).normalize().applyAxisAngle(new Vector3(0, 1, 0), turn);
    const elevation = (look.elevation * Math.PI) / 180;
    return new Vector3(flat.x * Math.cos(elevation), Math.sin(elevation), flat.z * Math.cos(elevation));
  }

  private applyDay(): void {
    const look = DAY[this.day];
    const dir = this.sunDirection(look);
    const reach = this.radius + 6;
    this.sun.color.set(look.sunColor);
    this.sun.intensity = look.sunPower;
    this.sun.position.copy(this.center).addScaledVector(dir, reach * 2);
    this.sun.target.position.copy(this.center);
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -reach;
    cam.right = cam.top = reach;
    cam.near = 0.5;
    cam.far = reach * 4;
    cam.updateProjectionMatrix();
    this.hemi.intensity = look.hemi;
    this.scene.environmentIntensity = look.env;
    for (const w of this.windowLights) {
      w.intensity = look.window;
      w.color.set(look.windowColor);
    }
    for (const l of this.lamps) {
      l.light.intensity = look.lamp;
      l.bulb.emissiveIntensity = look.lamp > 0 ? 2.2 : 0;
    }
    this.sky?.dispose();
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 256;
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, look.skyTop);
    grad.addColorStop(0.62, look.skyBottom);
    grad.addColorStop(1, look.skyBottom);
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
    this.sky = new CanvasTexture(c);
    this.sky.colorSpace = SRGBColorSpace;
    this.scene.background = this.sky;
    (this.ground.material as MeshStandardMaterial).color = new Color(this.day === 'night' ? '#2c3338' : '#ffffff');
  }

  // ---- מצלמה ----

  setMode(mode: ViewMode): void {
    this.mode = mode === 'inside' && this.rooms.length !== 1 ? 'orbit' : mode;
    this.resetCamera();
    this.invalidate();
  }

  getMode(): ViewMode {
    return this.mode;
  }

  private resetCamera(): void {
    if (this.mode === 'inside' && this.rooms.length === 1) {
      const room = this.rooms[0];
      const { w, l } = room.box;
      // נקודת העמידה: ליד הדלת אם יש, אחרת ליד פינה, ומבט אל מרכז החדר
      const door = room.openings.find((o) => o.kind === 'door');
      let x = Math.min(0.6, w / 4);
      let z = l - Math.min(0.6, l / 4);
      if (door) {
        const t = door.start + door.width / 2;
        const inset = 0.5;
        [x, z] = door.wall === 'n' ? [t, inset] : door.wall === 's' ? [t, l - inset] : door.wall === 'w' ? [inset, t] : [w - inset, t];
      }
      this.eye = { x, z, yaw: Math.atan2(w / 2 - x, l / 2 - z), pitch: -0.1, roomId: room.id };
      this.controls.enabled = false;
      this.camera.fov = 74;
      this.camera.near = 0.05;
    } else {
      this.controls.enabled = true;
      this.camera.fov = 40;
      this.camera.near = 0.1;
      const fit = this.radius / Math.sin((Math.min(this.camera.fov, this.camera.fov * this.camera.aspect) * Math.PI) / 360);
      const dir = new Vector3(0.55, 0.95, 1).normalize();
      this.camera.position.copy(this.center).addScaledVector(dir, Math.min(fit * 0.82, 150));
      this.controls.target.copy(this.center);
      this.controls.minDistance = 1.5;
      this.controls.maxDistance = Math.max(20, fit * 2.5);
      this.controls.update();
    }
    this.camera.updateProjectionMatrix();
  }

  private placeEye(): void {
    const room = this.rooms[0];
    if (!room) return;
    const eyeY = Math.min(1.6, room.box.h - 0.3);
    this.camera.position.set(room.x + this.eye.x, eyeY, room.z + this.eye.z);
    const cos = Math.cos(this.eye.pitch);
    this.camera.lookAt(
      this.camera.position.x + Math.sin(this.eye.yaw) * cos,
      eyeY + Math.sin(this.eye.pitch),
      this.camera.position.z + Math.cos(this.eye.yaw) * cos,
    );
  }

  /** פעולות מצלמה מכפתורים, כדי שאפשר יהיה לשלוט בהדמיה גם מהמקלדת. */
  nudge(action: Nudge): void {
    if (this.mode === 'inside') {
      const room = this.rooms[0];
      if (!room) return;
      if (action === 'left') this.eye.yaw += 0.3;
      else if (action === 'right') this.eye.yaw -= 0.3;
      else {
        const step = action === 'in' ? 0.4 : -0.4;
        const margin = 0.3;
        this.eye.x = Math.min(Math.max(this.eye.x + Math.sin(this.eye.yaw) * step, margin), Math.max(margin, room.box.w - margin));
        this.eye.z = Math.min(Math.max(this.eye.z + Math.cos(this.eye.yaw) * step, margin), Math.max(margin, room.box.l - margin));
      }
    } else {
      const offset = this.camera.position.clone().sub(this.controls.target);
      if (action === 'left' || action === 'right') offset.applyAxisAngle(new Vector3(0, 1, 0), action === 'left' ? -0.3 : 0.3);
      else {
        const length = offset.length() * (action === 'in' ? 0.82 : 1.22);
        offset.setLength(Math.min(Math.max(length, this.controls.minDistance), this.controls.maxDistance));
      }
      this.camera.position.copy(this.controls.target).add(offset);
      this.controls.update();
    }
    this.invalidate();
  }

  private onPointerDown = (e: PointerEvent) => {
    if (this.mode !== 'inside') return;
    this.drag = { x: e.clientX, y: e.clientY };
    this.canvas.setPointerCapture(e.pointerId);
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.drag || this.mode !== 'inside') return;
    this.eye.yaw += (e.clientX - this.drag.x) * 0.005;
    this.eye.pitch = Math.min(0.9, Math.max(-0.9, this.eye.pitch + (e.clientY - this.drag.y) * 0.004));
    this.drag = { x: e.clientX, y: e.clientY };
    this.invalidate();
  };

  private onPointerUp = () => {
    this.drag = null;
  };

  // ---- ציור ----

  resize(width: number, height: number): void {
    if (width < 2 || height < 2) return;
    const first = this.camera.aspect === 1 && this.frames === 0;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (first && this.mode === 'orbit') this.resetCamera();
    this.invalidate();
  }

  invalidate = (): void => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  };

  private setHidden(materials: Material[], extras: Object3D[], hidden: boolean): void {
    for (const m of materials) {
      m.colorWrite = !hidden;
      m.depthWrite = !hidden;
    }
    for (const o of extras) o.visible = !hidden;
  }

  private render(): void {
    const inside = this.mode === 'inside';
    if (inside) this.placeEye();
    // מבט בובות: מסתירים את הקירות והתקרה שבין המצלמה לחדר. החלקים המוסתרים ממשיכים להטיל צל
    const offset = new Vector3();
    for (const w of this.walls) {
      const outside = offset.copy(this.camera.position).sub(w.point).dot(w.normal) > 0;
      this.setHidden(w.hideMaterials, w.extras, !inside && outside);
    }
    for (const c of this.ceilings) this.setHidden([c.material], c.extras, !inside && this.camera.position.y > c.y);
    this.renderer.render(this.scene, this.camera);
    this.frames += 1;
    this.onFrame?.();
  }

  /** מצייר מחדש ומחזיר את התמונה כ-PNG. */
  snapshot(): Promise<Blob | null> {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.render();
    return new Promise((resolve) => this.canvas.toBlob(resolve, 'image/png'));
  }

  dispose(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('webglcontextrestored', this.invalidate);
    this.controls.dispose();
    this.clearContent();
    this.ground.geometry.dispose();
    (this.ground.material as Material).dispose();
    this.sky?.dispose();
    this.scene.environment?.dispose();
    this.pmrem.dispose();
    this.sun.dispose();
    this.shade.dispose();
    this.zoneMaterials.error.dispose();
    this.zoneMaterials.warning.dispose();
    disposeFurnitureMaterials();
    disposeTextures();
    this.renderer.dispose();
  }
}
