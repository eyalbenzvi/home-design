import { useState } from 'react';
import { startNewProject } from '../App';
import { DEFAULT_CONSTANTS, type Constants } from '../lib/schema';
import { getState, newProject, update, useApp, useProject } from '../store/store';
import { confirmDialog, download, notify, NumField, Page, TextField } from '../ui/ui';

const CONSTANT_LABELS: { key: keyof Constants; label: string; suffix?: string }[] = [
  { key: 'ceilingHeight', label: 'גובה תקרה לברירת מחדל', suffix: 'מטר' },
  { key: 'paintCoverage', label: 'כושר כיסוי של צבע', suffix: 'מ"ר לליטר' },
  { key: 'paintCoats', label: 'מספר שכבות צבע' },
  { key: 'paintWasteFactor', label: 'מקדם פחת לצבע' },
  { key: 'tileWaste', label: 'פחת ריצוף (0.1 = 10%)' },
  { key: 'tileBoxArea', label: 'שטח בקופסת ריצוף', suffix: 'מ"ר' },
  { key: 'curtainRodExtra', label: 'תוספת למוט וילון', suffix: 'מטר' },
  { key: 'curtainFoldFactor', label: 'מקדם קיפול לבד וילון' },
  { key: 'curtainHem', label: 'תוספת מכפלת לבד', suffix: 'מטר' },
  { key: 'fitClearance', label: 'מרווח נדרש במעבר בפתח', suffix: 'מטר' },
  { key: 'doorSwing', label: 'מרחק פתיחת דלת', suffix: 'מטר' },
];

export function Settings() {
  const project = useProject();
  const dirty = useApp((s) => s.dirty);
  const { settings } = project;
  const [name, setName] = useState('');
  const set = (patch: Partial<typeof settings>) => update((p) => ({ ...p, settings: { ...p.settings, ...patch } }));
  const addName = () => {
    const clean = name.trim();
    if (clean && !settings.familyNames.includes(clean)) set({ familyNames: [...settings.familyNames, clean] });
    setName('');
  };

  return (
    <Page title="הגדרות">
      <div className="card stack">
        <h2>הפרויקט</h2>
        <TextField label="שם הפרויקט" value={settings.projectName} onChange={(v) => set({ projectName: v })} />
        <NumField
          label='שיעור מע"מ'
          suffix="אחוזים"
          value={Math.round(settings.vatRate * 10000) / 100}
          onChange={(v) => set({ vatRate: v !== null && v >= 0 && v <= 100 ? v / 100 : settings.vatRate })}
        />
      </div>

      <div className="card">
        <h2>בני המשפחה</h2>
        <p className="muted">השמות משמשים להצבעה במסך ההחלטות.</p>
        <ul className="chips" aria-label="בני המשפחה" style={{ marginBottom: 12 }}>
          {settings.familyNames.map((n) => (
            <li key={n} className="chip">
              {n}
              <button type="button" className="btn-plain" aria-label={`הסרת ${n}`} onClick={() => set({ familyNames: settings.familyNames.filter((x) => x !== n) })}>✕</button>
            </li>
          ))}
        </ul>
        <form className="grid wide" onSubmit={(e) => { e.preventDefault(); addName(); }}>
          <TextField label="שם להוספה" value={name} onChange={setName} />
          <button type="submit" className="btn" disabled={!name.trim()}>הוספת שם</button>
        </form>
      </div>

      <div className="card">
        <h2>קבועי חישוב</h2>
        <p className="muted">הערכים שלפיהם מחושבים צבע, ריצוף, וילונות והתאמת פריטים.</p>
        <div className="grid wide">
          {CONSTANT_LABELS.map((c) => (
            <NumField
              key={c.key}
              label={c.label}
              suffix={c.suffix}
              value={settings.constants[c.key]}
              onChange={(v) => { if (v !== null && v >= 0 && (v > 0 || DEFAULT_CONSTANTS[c.key] < 1)) set({ constants: { ...settings.constants, [c.key]: v } }); }}
            />
          ))}
        </div>
        <button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => set({ constants: { ...DEFAULT_CONSTANTS } })}>חזרה לערכי ברירת המחדל</button>
      </div>

      <div className="card">
        <h2>ייצוא ואיפוס</h2>
        <p>ייצוא ל-JSON מיועד לגיבוי קריא או לעיבוד בכלים אחרים. הוא לא כולל את הקבצים המצורפים. לגיבוי מלא השתמשו ב"שמור לקובץ".</p>
        <div className="row">
          <button
            type="button"
            className="btn"
            onClick={() => {
              download(`${settings.projectName || 'הבית שלנו'}.json`, JSON.stringify(getState().project, null, 2), 'application/json');
              notify('הקובץ יוצא.');
            }}
          >ייצוא ל-JSON</button>
          <button type="button" className="btn" onClick={() => void startNewProject(dirty)}>פרויקט חדש</button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={async () => {
              if (await confirmDialog({ title: 'איפוס כל הנתונים', message: 'כל הנתונים שבמכשיר הזה יימחקו, כולל קבצים מצורפים. קבצים ששמרתם בעבר לא ייפגעו. להמשיך?', confirmLabel: 'מחיקת הכול', danger: true })) {
                await newProject();
                notify('כל הנתונים אופסו.');
              }
            }}
          >איפוס כל הנתונים</button>
        </div>
      </div>
    </Page>
  );
}
