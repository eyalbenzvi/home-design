import { useState } from 'react';
import { HOME_TYPES, RENOVATION_WORKS } from '../lib/schema';
import { update, useProject } from '../store/store';
import { Check, go, NumField, Page, TextField } from '../ui/ui';

type Profile = ReturnType<typeof useProject>['profile'];

/** שאלון של שאלה אחת בכל מסך. כל תשובה נשמרת מיד. */
export function Profile() {
  const profile = useProject().profile;
  const [step, setStep] = useState(0);
  const set = (patch: Partial<Profile>) => update((p) => ({ ...p, profile: { ...p.profile, ...patch } }));

  const steps = ['type', 'area', 'height', 'renovated', ...(profile.renovated ? ['works'] : []), 'summary'];
  const current = steps[Math.min(step, steps.length - 1)];
  const last = current === 'summary';
  const questionCount = steps.length - 1;

  return (
    <Page title="פרופיל הבית">
      <form
        className="wizard card"
        onSubmit={(e) => {
          e.preventDefault();
          if (last) {
            set({ completed: true });
            go('rooms');
          } else {
            setStep(step + 1);
          }
        }}
      >
        {!last && (
          <p className="muted" aria-live="polite">
            שאלה {step + 1} מתוך {questionCount}
            <progress value={step + 1} max={questionCount} aria-label="התקדמות בשאלון" />
          </p>
        )}

        {current === 'type' && (
          <fieldset>
            <legend>איזה בית זה?</legend>
            {HOME_TYPES.map((t) => (
              <label key={t} className="choice">
                <input type="radio" name="homeType" checked={profile.homeType === t} onChange={() => set({ homeType: t })} />
                {t}
              </label>
            ))}
          </fieldset>
        )}
        {current === 'area' && (
          <fieldset>
            <legend>מה שטח הבית?</legend>
            <NumField label="שטח הבית" suffix='מ"ר' value={profile.area} onChange={(v) => set({ area: v })} hint="אם לא יודעים, אפשר לדלג ולמלא אחר כך." />
          </fieldset>
        )}
        {current === 'height' && (
          <fieldset>
            <legend>מה גובה התקרה?</legend>
            <NumField label="גובה התקרה" suffix="מטר" value={profile.ceilingHeight} onChange={(v) => set({ ceilingHeight: v && v > 0 ? v : 2.6 })} hint="ברוב הבתים 2.6 מטר. הגובה משמש לחישוב כמות הצבע." />
          </fieldset>
        )}
        {current === 'renovated' && (
          <fieldset>
            <legend>האם הבית עבר שיפוץ?</legend>
            <label className="choice"><input type="radio" name="renovated" checked={profile.renovated === true} onChange={() => set({ renovated: true })} />כן, הבית שופץ</label>
            <label className="choice"><input type="radio" name="renovated" checked={profile.renovated === false} onChange={() => set({ renovated: false, renovationWorks: [] })} />לא, הבית חדש או לא שופץ</label>
          </fieldset>
        )}
        {current === 'works' && (
          <fieldset>
            <legend>מה נעשה בשיפוץ?</legend>
            {RENOVATION_WORKS.map((w) => (
              <Check
                key={w}
                label={w}
                checked={profile.renovationWorks.includes(w)}
                onChange={(on) => set({ renovationWorks: on ? [...profile.renovationWorks, w] : profile.renovationWorks.filter((x) => x !== w) })}
              />
            ))}
            <TextField label="משהו נוסף?" value={profile.renovationNotes} onChange={(v) => set({ renovationNotes: v })} />
          </fieldset>
        )}
        {current === 'summary' && (
          <div>
            <h2>סיכום</h2>
            <table>
              <tbody>
                <tr><th scope="row">סוג הבית</th><td>{profile.homeType || 'לא נבחר'}</td></tr>
                <tr><th scope="row">שטח</th><td>{profile.area ? `${profile.area} מ"ר` : 'לא הוזן'}</td></tr>
                <tr><th scope="row">גובה תקרה</th><td>{profile.ceilingHeight} מטר</td></tr>
                <tr><th scope="row">שיפוץ</th><td>{profile.renovated === null ? 'לא נענה' : profile.renovated ? `כן: ${[...profile.renovationWorks, profile.renovationNotes].filter(Boolean).join(', ') || 'לא פורט'}` : 'לא'}</td></tr>
              </tbody>
            </table>
            <p style={{ marginTop: 12 }}>אפשר לחזור ולשנות בכל רגע.</p>
          </div>
        )}

        <div className="row between">
          <button type="button" className="btn" disabled={step === 0} onClick={() => setStep(step - 1)}>הקודם</button>
          <button type="submit" className="btn btn-primary">{last ? 'סיום, ממשיכים לחדרים' : 'הבא'}</button>
        </div>
      </form>
    </Page>
  );
}
