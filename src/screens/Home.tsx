import { useMemo } from 'react';
import { startNewProject } from '../App';
import { currentAlerts } from '../lib/alerts';
import { BundlePicker } from './BundlePicker';
import { daysBetween, formatDateHe, toISODate } from '../lib/calc';
import { useApp, useProject } from '../store/store';
import { Page } from '../ui/ui';

export function MoveInCounter({ date }: { date: string | null }) {
  if (!date) {
    return (
      <div className="card">
        <h2>מתי נכנסים?</h2>
        <p>קבעו תאריך כניסה כדי לראות כמה ימים נשארו. <a href="#/timeline">לקביעת תאריך</a></p>
      </div>
    );
  }
  const days = daysBetween(toISODate(new Date()), date);
  return (
    <div className="counter" data-testid="movein-counter">
      {days > 0 && <><span className="big">{days}</span><span>ימים לכניסה לבית, בתאריך {formatDateHe(date)}</span></>}
      {days === 0 && <span className="big">נכנסים היום</span>}
      {days < 0 && <span>נכנסתם לבית לפני {Math.abs(days)} ימים. בשעה טובה.</span>}
    </div>
  );
}

export function Home() {
  const project = useProject();
  const rules = useApp((s) => s.rules);
  const dirty = useApp((s) => s.dirty);
  const alerts = useMemo(() => currentAlerts({ project, rules }), [project, rules]);
  const openTasks = project.tasks.filter((t) => !t.done).length;
  const toBuy = project.shopping.filter((s) => !s.done).length;
  const undecided = project.decisions.filter((d) => !d.chosenOptionId).length;

  const tiles = [
    { path: 'rooms', label: 'חדרים', info: `${project.rooms.length} חדרים` },
    { path: 'measure', label: 'מדידה', info: `${project.measurements.length} מדידות` },
    { path: 'decisions', label: 'החלטות', info: `${undecided} פתוחות` },
    { path: 'shopping', label: 'קניות', info: `${toBuy} לקנות` },
    { path: 'quotes', label: 'הצעות מחיר', info: `${project.quotes.length} הצעות` },
    { path: 'timeline', label: 'לוח זמנים', info: `${openTasks} משימות פתוחות` },
    { path: 'documents', label: 'מסמכים ואחריות', info: `${project.documents.length} מסמכים` },
    { path: 'settings', label: 'הגדרות', info: 'שמות, מע"מ, חישובים' },
  ];

  return (
    <Page title={project.settings.projectName}>
      <MoveInCounter date={project.profile.moveInDate} />
      <div className="card" data-testid="home-upload">
        <h2>העלאת מסמכים</h2>
        <p>יש לכם קובץ zip או תיקייה עם הניירת של הבית? העלו הכול כאן. הצעות מחיר, תוכניות, קבלות ותעודות אחריות יזוהו וייכנסו כל אחד למקום שלו.</p>
        <BundlePicker />
      </div>
      {!project.profile.completed && (
        <div className="card">
          <h2>מתחילים מכאן</h2>
          <p>כמה שאלות קצרות על הבית, כדי שהחישובים יתאימו לכם.</p>
          <a className="btn btn-primary" href="#/profile">למילוי פרופיל הבית</a>
        </div>
      )}
      <h2>דברים שכדאי לשים לב אליהם</h2>
      {alerts.length === 0 ? (
        <p className="empty">אין כרגע התראות.</p>
      ) : (
        <ul aria-label="התראות">
          {alerts.map((a) => (
            <li key={a.id} className={`alert ${a.severity}`}>
              <strong>{a.title}</strong>
              {a.message} <a href={a.link}>לפרטים</a>
            </li>
          ))}
        </ul>
      )}
      <h2 style={{ marginTop: 20 }}>המסכים שלכם</h2>
      <ul className="tiles">
        {tiles.map((t) => (
          <li key={t.path}><a className="tile" href={`#/${t.path}`}>{t.label}<small>{t.info}</small></a></li>
        ))}
      </ul>
      <div className="card" style={{ marginTop: 20 }}>
        <h2>הנתונים נשארים אצלכם</h2>
        <p>שום דבר לא נשלח לאינטרנט. הפרויקט נשמר אוטומטית במכשיר הזה כגיבוי ביניים. כדי לגבות או להעביר למכשיר אחר, לחצו "שמור לקובץ" ושמרו את הקובץ במקום בטוח.</p>
        <button type="button" className="btn" onClick={() => void startNewProject(dirty)}>פרויקט חדש</button>
      </div>
    </Page>
  );
}
