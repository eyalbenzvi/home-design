import { addDays } from './calc';
import { newId, type Task } from './schema';

/** תבנית משימות לכניסה. daysBefore: כמה ימים לפני הכניסה כדאי לסיים. */
export const TASK_TEMPLATE: { title: string; category: string; daysBefore: number }[] = [
  { title: 'הזמנת הובלה', category: 'הובלה', daysBefore: 30 },
  { title: 'תיאום חיבור אינטרנט וטלפון', category: 'חשמל ותקשורת', daysBefore: 21 },
  { title: 'העברת חשבון החשמל על שמנו', category: 'חשמל ותקשורת', daysBefore: 14 },
  { title: 'ביטוח מבנה ותכולה', category: 'ביטוח', daysBefore: 14 },
  { title: 'תיאום אספקת ריהוט ומוצרי חשמל', category: 'אספקה', daysBefore: 10 },
  { title: 'רישום מונה המים והעברת החשבון', category: 'מים', daysBefore: 7 },
  { title: 'אריזת הבית הקודם', category: 'הובלה', daysBefore: 7 },
  { title: 'רשימת כלי בית בסיסיים ליום הראשון', category: 'כלי בית', daysBefore: 5 },
  { title: 'ניקיון יסודי לפני הכניסה', category: 'ניקיון', daysBefore: 3 },
];

/** מוסיף את משימות התבנית שעוד לא קיימות (לפי כותרת). תאריכי יעד נגזרים מתאריך הכניסה, אם נקבע. */
export function addTemplateTasks(tasks: Task[], moveInDate: string | null, makeId: () => string = () => newId('task')): Task[] {
  const existing = new Set(tasks.map((t) => t.title));
  const added = TASK_TEMPLATE.filter((t) => !existing.has(t.title)).map((t) => ({
    id: makeId(), title: t.title, category: t.category, dueDate: moveInDate ? addDays(moveInDate, -t.daysBefore) : null, done: false,
  }));
  return added.length ? [...tasks, ...added] : tasks;
}
