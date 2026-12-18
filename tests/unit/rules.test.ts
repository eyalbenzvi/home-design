import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluateRules, matchesKeyword, parseRulesFile, type Rule } from '../../src/lib/rules';
import { createEmptyProject, type Project, type Quote, ITEM_EXTRA, OPENING_EXTRA } from '../../src/lib/schema';

const rules = parseRulesFile(JSON.parse(readFileSync(new URL('../../public/rules.json', import.meta.url), 'utf8')));
const TODAY = '2026-12-18';

const goodQuote = (patch: Partial<Quote> = {}): Quote => ({
  id: 'q1', supplier: 'ספק לדוגמה', date: '2026-12-01', validUntil: '2027-01-31', vatMode: 'excluded',
  lines: [{ id: 'l1', description: 'ארון', qty: 2, unitPrice: 500, total: 1000, confidence: 1, needsReview: false }],
  subtotal: 1000, discount: null, vatAmount: 180, total: 1180, terms: { installation: true, delivery: true, warranty: true },
  fileId: null, notes: '', source: 'manual', createdAt: '2026-12-01T00:00:00.000Z', ...patch,
});
const project = (patch: Partial<Project> = {}): Project => ({ ...createEmptyProject(), ...patch });
const ids = (p: Project, r: Rule[] = rules) => evaluateRules(p, r, TODAY).map((a) => a.ruleId);

describe('rules.json', () => {
  it('נטען ומכיל את כל סוגי הכללים הנדרשים', () => {
    expect(new Set(rules.map((r) => r.type))).toEqual(new Set(['quoteMath', 'quoteNoVat', 'quoteExpired', 'quoteMissingTerm', 'itemFit', 'proReferral', 'warrantyEnding', 'moveInSoon']));
    expect(rules.filter((r) => r.type === 'quoteMissingTerm').map((r) => r.params.term).sort()).toEqual(['delivery', 'installation', 'warranty']);
    expect(rules.filter((r) => r.type === 'proReferral')).toHaveLength(3);
  });
  it('קובץ כללים פגום נדחה', () => {
    expect(() => parseRulesFile({ version: 1, rules: [{ id: 'x', type: 'לא קיים', title: '', message: '' }] })).toThrow();
  });
});

describe('דגלים בהצעות מחיר', () => {
  it('הצעה תקינה: בלי התראות', () => {
    expect(ids(project({ quotes: [goodQuote()] }))).toEqual([]);
  });
  it('חשבון לא מסתדר', () => {
    const alerts = evaluateRules(project({ quotes: [goodQuote({ total: 1500 })] }), rules, TODAY);
    expect(alerts.map((a) => a.ruleId)).toEqual(['quote-math']);
    expect(alerts[0].message).toContain('1,180');
    expect(alerts[0].link).toBe('#/quotes/q1');
  });
  it('אין מע"מ מצוין', () => {
    expect(ids(project({ quotes: [goodQuote({ vatMode: 'unknown', vatAmount: null, subtotal: null, total: 1000 })] }))).toEqual(['quote-no-vat']);
  });
  it('תוקף פג, אבל לא ביום האחרון של התוקף', () => {
    expect(ids(project({ quotes: [goodQuote({ validUntil: '2026-12-17' })] }))).toEqual(['quote-expired']);
    expect(ids(project({ quotes: [goodQuote({ validUntil: '2026-12-18' })] }))).toEqual([]);
  });
  it('חסרים התקנה, משלוח ואחריות', () => {
    const q = goodQuote({ terms: { installation: false, delivery: false, warranty: false } });
    expect(ids(project({ quotes: [q] }))).toEqual(['quote-no-installation', 'quote-no-delivery', 'quote-no-warranty']);
  });
  it('כלל מושבת לא מייצר התראה, וסובלנות ניתנת לעריכה בקובץ', () => {
    const q = goodQuote({ total: 1200 });
    expect(ids(project({ quotes: [q] }))).toEqual(['quote-math']);
    expect(ids(project({ quotes: [q] }), rules.map((r) => (r.id === 'quote-math' ? { ...r, enabled: false } : r)))).toEqual([]);
    expect(ids(project({ quotes: [q] }), rules.map((r) => (r.id === 'quote-math' ? { ...r, params: { toleranceAbs: 25, tolerancePct: 0 } } : r)))).toEqual([]);
  });
});

describe('הפניה לאיש מקצוע', () => {
  it('מילת מפתח כמילה שלמה, עם תחיליות', () => {
    expect(matchesKeyword('התקנת נקודת חשמל למזגן', 'נקודת חשמל')).toBe(true);
    expect(matchesKeyword('החלפת שקע במטבח', 'שקע')).toBe(true);
    expect(matchesKeyword('תיקון בשקע', 'שקע')).toBe(true);
    expect(matchesKeyword('ארגז כלים', 'בלון גז')).toBe(false);
    expect(matchesKeyword('השקעה לטווח ארוך', 'שקע')).toBe(false);
  });
  it('עבודת חשמל בהצעה מפנה לחשמלאי מוסמך, בלי הכרעה טכנית', () => {
    const q = goodQuote({ lines: [{ id: 'l1', description: 'התקנת נקודת חשמל למזגן', qty: 2, unitPrice: 500, total: 1000, confidence: 1, needsReview: false }] });
    const alerts = evaluateRules(project({ quotes: [q] }), rules, TODAY);
    expect(alerts.map((a) => a.ruleId)).toEqual(['pro-electric']);
    expect(alerts[0].message).toContain('חשמלאי מוסמך');
    expect(alerts[0].message).toContain('לא מכריעה');
  });
  it('גז ומבנה בהחלטות ובמשימות', () => {
    const p = project({
      decisions: [{ id: 'd1', title: 'חיבור גז לכיריים', roomId: null, category: 'אחר', options: [], votes: [], chosenOptionId: null, shoppingItemId: null }],
      tasks: [{ id: 't1', title: 'שבירת קיר בין המטבח לסלון', category: 'אחר', dueDate: null, done: false }, { id: 't2', title: 'הריסת קיר', category: 'אחר', dueDate: null, done: true }],
    });
    expect(ids(p).sort()).toEqual(['pro-gas', 'pro-structure']);
  });
  it('משימה מנהלתית כמו העברת חשבון החשמל לא מפעילה הפניה', () => {
    expect(ids(project({ tasks: [{ id: 't1', title: 'העברת חשבון החשמל על שמנו', category: 'חשמל ותקשורת', dueDate: null, done: false }] }))).toEqual([]);
  });
});

describe('פריט לא ייכנס', () => {
  const room = {
    id: 'r1', name: 'חדר שינה', type: 'חדר שינה', width: 3, length: 3.5, polygon: [], height: null, status: 'empty' as const,
    openings: [{ id: 'o1', kind: 'door' as const, width: 0.8, height: 2.05, wall: null, ...OPENING_EXTRA }], needs: { paint: false, flooring: false, curtains: false }, notes: '', finish: { floor: null, wall: null }, plan: null
  };
  it('פריט רחב מהפתח', () => {
    const alerts = evaluateRules(project({ rooms: [{ ...room, items: [{ id: 'i1', name: 'ארון', width: 0.9, depth: 0.6, ...ITEM_EXTRA }] }] }), rules, TODAY);
    expect(alerts.map((a) => a.ruleId)).toEqual(['item-fit']);
    expect(alerts[0].message).toContain('הפתח צר מדי');
  });
  it('פריט שנכנס לא מייצר התראה', () => {
    expect(ids(project({ rooms: [{ ...room, items: [{ id: 'i1', name: 'שידה', width: 0.6, depth: 0.5, ...ITEM_EXTRA }] }] }))).toEqual([]);
  });
  it('הפתח הרחב ביותר בחדר הוא שקובע', () => {
    const wide = { ...room, openings: [...room.openings, { id: 'o2', kind: 'door' as const, width: 1.2, height: 2.05, wall: null, ...OPENING_EXTRA }], items: [{ id: 'i1', name: 'ארון', width: 0.9, depth: 0.6, ...ITEM_EXTRA }] };
    expect(ids(project({ rooms: [wide] }))).toEqual([]);
  });
});

describe('אחריות וכניסה', () => {
  const warranty = (purchaseDate: string, months: number) => ({ id: 'w1', item: 'מקרר', supplier: '', purchaseDate, months, documentId: null });
  it('תזכורת 30 יום לפני סיום האחריות', () => {
    // נקנה ב-2025-01-10 עם 24 חודשים: מסתיים ב-2027-01-10, עוד 23 ימים
    const alerts = evaluateRules(project({ warranties: [warranty('2025-01-10', 24)] }), rules, TODAY);
    expect(alerts.map((a) => a.ruleId)).toEqual(['warranty-ending']);
    expect(alerts[0].message).toContain('10/01/2027');
    expect(alerts[0].message).toContain('23');
  });
  it('גבולות: בדיוק 30 יום כן, 31 יום לא, אחריות שהסתיימה לא', () => {
    expect(ids(project({ warranties: [warranty('2026-01-17', 12)] }))).toEqual(['warranty-ending']); // 2027-01-17, עוד 30
    expect(ids(project({ warranties: [warranty('2026-01-18', 12)] }))).toEqual([]); // עוד 31
    expect(ids(project({ warranties: [warranty('2025-12-18', 12)] }))).toEqual(['warranty-ending']); // מסתיים היום
    expect(ids(project({ warranties: [warranty('2025-12-17', 12)] }))).toEqual([]); // הסתיים אתמול
  });
  it('כניסה קרובה עם משימות פתוחות', () => {
    const base = project();
    const tasks = [{ id: 't1', title: 'ניקיון', category: 'ניקיון', dueDate: null, done: false }, { id: 't2', title: 'ביטוח', category: 'ביטוח', dueDate: null, done: true }];
    const soon = { ...base, profile: { ...base.profile, moveInDate: '2026-12-28' }, tasks };
    const alerts = evaluateRules(soon, rules, TODAY);
    expect(alerts.map((a) => a.ruleId)).toEqual(['movein-soon']);
    expect(alerts[0].message).toBe('נשארו 10 ימים לכניסה ועדיין יש 1 משימות פתוחות.');
    expect(ids({ ...soon, profile: { ...soon.profile, moveInDate: '2027-02-01' } })).toEqual([]);
    expect(ids({ ...soon, tasks: tasks.map((t) => ({ ...t, done: true })) })).toEqual([]);
    expect(ids({ ...soon, profile: { ...soon.profile, moveInDate: '2026-12-10' } })).toEqual([]);
  });
});
