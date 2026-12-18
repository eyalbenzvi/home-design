import { useState } from 'react';
import { daysBetween, formatDateHe, toISODate } from '../lib/calc';
import { newId, TASK_CATEGORIES, type Task } from '../lib/schema';
import { addTemplateTasks } from '../lib/taskTemplate';
import { update, useProject } from '../store/store';
import { Empty, Field, Page, SelectField, TextField } from '../ui/ui';
import { MoveInCounter } from './Home';

const patch = (id: string, change: Partial<Task>) => update((p) => ({ ...p, tasks: p.tasks.map((t) => (t.id === id ? { ...t, ...change } : t)) }));

export function DateField(props: { label: string; value: string | null; onChange: (v: string | null) => void }) {
  return (
    <Field label={props.label}>
      {(id) => <input id={id} type="date" value={props.value ?? ''} onChange={(e) => props.onChange(/^\d{4}-\d{2}-\d{2}$/.test(e.target.value) ? e.target.value : null)} />}
    </Field>
  );
}

function TaskRow({ task, today }: { task: Task; today: string }) {
  const [editing, setEditing] = useState(false);
  const late = !task.done && task.dueDate !== null && daysBetween(today, task.dueDate) < 0;
  return (
    <li data-testid="task">
      <div className="shop-item">
        <input type="checkbox" checked={task.done} aria-label={`בוצע: ${task.title}`} style={{ width: 26, height: 26 }} onChange={(e) => patch(task.id, { done: e.target.checked })} />
        <span className={`grow ${task.done ? 'done-text' : ''}`}><strong>{task.title}</strong>{task.dueDate ? `, עד ${formatDateHe(task.dueDate)}` : ''}</span>
        <span className="chip">{task.category}</span>
        {late && <span className="chip warn">באיחור</span>}
        <button type="button" className="btn" aria-expanded={editing} aria-label={`${editing ? 'סגירה' : 'עריכה'}: ${task.title}`} onClick={() => setEditing(!editing)}>{editing ? 'סגירה' : 'עריכה'}</button>
      </div>
      {editing && (
        <div className="grid wide" style={{ padding: '8px 0 14px' }}>
          <TextField label="המשימה" value={task.title} onChange={(v) => patch(task.id, { title: v })} />
          <DateField label="תאריך יעד" value={task.dueDate} onChange={(v) => patch(task.id, { dueDate: v })} />
          <SelectField label="תחום" value={task.category} onChange={(v) => patch(task.id, { category: v })} options={TASK_CATEGORIES} />
          <button type="button" className="btn btn-danger" onClick={() => update((p) => ({ ...p, tasks: p.tasks.filter((t) => t.id !== task.id) }))}>מחיקת המשימה</button>
        </div>
      )}
    </li>
  );
}

export function Timeline() {
  const project = useProject();
  const today = toISODate(new Date());
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [category, setCategory] = useState<string>('אחר');
  const tasks = [...project.tasks].sort((a, b) => Number(a.done) - Number(b.done) || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
  const open = project.tasks.filter((t) => !t.done).length;

  return (
    <Page title="לוח זמנים לכניסה" intro="מה צריך לסדר לפני שנכנסים, ומתי.">
      <MoveInCounter date={project.profile.moveInDate} />
      <div className="card">
        <div className="grid wide">
          <DateField label="תאריך הכניסה לבית" value={project.profile.moveInDate} onChange={(v) => update((p) => ({ ...p, profile: { ...p.profile, moveInDate: v } }))} />
          <button type="button" className="btn btn-primary" onClick={() => update((p) => ({ ...p, tasks: addTemplateTasks(p.tasks, p.profile.moveInDate) }))}>הוספת משימות מהתבנית</button>
        </div>
        <p className="muted" style={{ marginTop: 8 }}>התבנית כוללת חשמל ותקשורת, מים, ביטוח, הובלה, ניקיון, אספקה וכלי בית. אם קבעתם תאריך כניסה, המשימות יקבלו תאריכי יעד לפיו.</p>
      </div>
      <h2>משימות ({open} פתוחות מתוך {project.tasks.length})</h2>
      {tasks.length === 0 ? <Empty>עדיין אין משימות. אפשר להתחיל מהתבנית.</Empty> : (
        <ul className="card">{tasks.map((t) => <TaskRow key={t.id} task={t} today={today} />)}</ul>
      )}
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          update((p) => ({ ...p, tasks: [...p.tasks, { id: newId('task'), title: title.trim(), category, dueDate, done: false }] }));
          setTitle('');
          setDueDate(null);
        }}
      >
        <h2>משימה חדשה</h2>
        <div className="grid wide">
          <TextField label="מה צריך לעשות?" value={title} onChange={setTitle} />
          <DateField label="עד מתי?" value={dueDate} onChange={setDueDate} />
          <SelectField label="תחום" value={category} onChange={setCategory} options={TASK_CATEGORIES} />
          <button type="submit" className="btn btn-primary" disabled={!title.trim()}>הוספת משימה</button>
        </div>
      </form>
    </Page>
  );
}
