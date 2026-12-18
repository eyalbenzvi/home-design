import { lazy, Suspense, useEffect, useRef } from 'react';
import { UserError } from './lib/schema';
import { exportArchive, importArchive, newProject, useApp } from './store/store';
import { confirmDialog, download, FileButton, notify, UiLayer, useRoute } from './ui/ui';
import { Home } from './screens/Home';
import { Profile } from './screens/Profile';
import { Rooms } from './screens/Rooms';
import { Decisions } from './screens/Decisions';
import { Shopping } from './screens/Shopping';
import { Timeline } from './screens/Timeline';
import { Settings } from './screens/Settings';

const Measure = lazy(() => import('./screens/Measure').then((m) => ({ default: m.Measure })));
const Quotes = lazy(() => import('./screens/Quotes').then((m) => ({ default: m.Quotes })));
const Documents = lazy(() => import('./screens/Documents').then((m) => ({ default: m.Documents })));
const Bundle = lazy(() => import('./screens/Bundle').then((m) => ({ default: m.Bundle })));

const View3D = lazy(() => import('./screens/View3D').then((m) => ({ default: m.View3D })));

export const NAV = [
  { path: '', label: 'בית', icon: '⌂' },
  { path: 'bundle', label: 'העלאת מסמכים', icon: '⇪' },
  { path: 'profile', label: 'פרופיל הבית', icon: '☰' },
  { path: 'rooms', label: 'חדרים', icon: '▦' },
  { path: 'view3d', label: 'הדמיה תלת ממדית', icon: '◈' },
  { path: 'measure', label: 'מדידה', icon: '↔' },
  { path: 'decisions', label: 'החלטות', icon: '✓' },
  { path: 'shopping', label: 'קניות', icon: '☑' },
  { path: 'quotes', label: 'הצעות מחיר', icon: '₪' },
  { path: 'timeline', label: 'לוח זמנים', icon: '◷' },
  { path: 'documents', label: 'מסמכים ואחריות', icon: '▤' },
  { path: 'settings', label: 'הגדרות', icon: '⚙' },
] as const;

const BOTTOM = ['', 'bundle', 'rooms', 'quotes'];

/** אם יש שינויים שלא נשמרו לקובץ, מבקש אישור לפני פעולה שמחליפה את הפרויקט. */
export async function confirmDiscard(dirty: boolean, action: string): Promise<boolean> {
  if (!dirty) return true;
  return confirmDialog({
    title: 'יש שינויים שלא נשמרו לקובץ',
    message: `אם תמשיכו ל${action}, השינויים שלא נשמרו לקובץ יאבדו. להמשיך בכל זאת?`,
    confirmLabel: 'להמשיך בלי לשמור',
    cancelLabel: 'חזרה',
    danger: true,
  });
}

export async function saveToFile(): Promise<void> {
  try {
    const { name, data } = await exportArchive();
    download(name, data, 'application/zip');
    notify(`הפרויקט נשמר לקובץ "${name}". שמרו אותו במקום בטוח.`);
  } catch {
    notify('השמירה לקובץ נכשלה. נסו שוב.', 'error');
  }
}

export async function loadFromFile(data: Uint8Array, dirty: boolean): Promise<void> {
  if (!(await confirmDiscard(dirty, 'טעינת קובץ'))) return;
  try {
    const warnings = await importArchive(data, () => {
      window.location.hash = '#/';
    });
    notify('הפרויקט נטען מהקובץ.');
    for (const w of warnings) notify(w, 'error');
  } catch (err) {
    notify(err instanceof UserError ? err.message : 'טעינת הקובץ נכשלה. הפרויקט הנוכחי לא השתנה.', 'error');
  }
}

export async function startNewProject(dirty: boolean): Promise<void> {
  if (!(await confirmDiscard(dirty, 'פרויקט חדש'))) return;
  await newProject();
  notify('נפתח פרויקט חדש.');
  window.location.hash = '#/profile';
}

function Screen({ route }: { route: string[] }) {
  switch (route[0] ?? '') {
    case '': return <Home />;
    case 'profile': return <Profile />;
    case 'rooms': return <Rooms />;
    case 'view3d': return <View3D sub={route.slice(1)} />;
    case 'measure': return <Measure />;
    case 'decisions': return <Decisions />;
    case 'shopping': return <Shopping />;
    case 'quotes': return <Quotes sub={route.slice(1)} />;
    case 'timeline': return <Timeline />;
    case 'documents': return <Documents />;
    case 'bundle': return <Bundle />;
    case 'settings': return <Settings />;
    case 'menu': return <Menu />;
    default:
      return (
        <section className="page">
          <h1>הדף לא נמצא</h1>
          <p><a href="#/">חזרה למסך הבית</a></p>
        </section>
      );
  }
}

function Menu() {
  return (
    <section className="page">
      <h1>כל המסכים</h1>
      <ul className="tiles">
        {NAV.map((n) => (
          <li key={n.path}><a className="tile" href={`#/${n.path}`}><span aria-hidden="true" className="tile-icon">{n.icon}</span>{n.label}</a></li>
        ))}
      </ul>
    </section>
  );
}

export function App() {
  const ready = useApp((s) => s.ready);
  const dirty = useApp((s) => s.dirty);
  const projectName = useApp((s) => s.project.settings.projectName);
  const storageError = useApp((s) => s.storageError);
  const route = useRoute();
  const current = route[0] ?? '';
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [current]);

  if (!ready) return <div className="loading" role="status">טוען את הפרויקט...</div>;

  return (
    <div className="app">
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>דילוג לתוכן</a>
      <header className="top">
        <div className="top-row">
          <a className="brand" href="#/" aria-label="הבית שלנו, מסך הבית">
            <span className="brand-name">הבית שלנו</span>
            {projectName !== 'הבית שלנו' && <span className="brand-project">{projectName}</span>}
          </a>
          <span className={dirty ? 'save-state unsaved' : 'save-state'} data-testid="save-state">
            {dirty ? 'יש שינויים שלא נשמרו לקובץ' : 'הכול שמור'}
          </span>
        </div>
        <div className="top-actions">
          <button type="button" className="btn btn-primary" onClick={() => void saveToFile()}>שמור לקובץ</button>
          <FileButton label="טען מקובץ" accept=".homeproj,application/zip" testId="load-file" onFile={(_, data) => void loadFromFile(data, dirty)} />
        </div>
      </header>
      {storageError && <div className="banner" role="alert">{storageError}</div>}
      <div className="body">
        <nav className="side" aria-label="ניווט ראשי">
          <ul>
            {NAV.map((n) => (
              <li key={n.path}>
                <a href={`#/${n.path}`} aria-current={current === n.path ? 'page' : undefined}>
                  <span aria-hidden="true" className="nav-icon">{n.icon}</span>{n.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <main id="main" ref={mainRef} tabIndex={-1}>
          <Suspense fallback={<div className="loading" role="status">טוען...</div>}>
            <Screen route={route} />
          </Suspense>
        </main>
      </div>
      <nav className="bottom" aria-label="ניווט מהיר">
        {NAV.filter((n) => BOTTOM.includes(n.path)).map((n) => (
          <a key={n.path} href={`#/${n.path}`} aria-current={current === n.path ? 'page' : undefined}>
            <span aria-hidden="true" className="nav-icon">{n.icon}</span>{n.label}
          </a>
        ))}
        <a href="#/menu" aria-current={current === 'menu' ? 'page' : undefined}><span aria-hidden="true" className="nav-icon">⋯</span>עוד</a>
      </nav>
      <UiLayer />
    </div>
  );
}
