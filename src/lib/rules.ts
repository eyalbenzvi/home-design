// מנוע התראות. הכללים עצמם (טקסטים, ספים ומילות מפתח) נטענים מ-rules.json ואפשר לערוך אותם בלי לגעת בקוד.
import { z } from 'zod';
import { checkQuoteMath, daysBetween, fitCheck, formatDateHe, warrantyEnd, type MathIssue } from './calc';
import type { Project, Quote } from './schema';

export const RuleSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['quoteMath', 'quoteNoVat', 'quoteExpired', 'quoteMissingTerm', 'itemFit', 'proReferral', 'warrantyEnding', 'moveInSoon']),
  enabled: z.boolean().default(true),
  severity: z.enum(['info', 'warning']).default('warning'),
  title: z.string(),
  message: z.string(),
  params: z.record(z.string(), z.unknown()).default({}),
});
export type Rule = z.infer<typeof RuleSchema>;

export const RulesFileSchema = z.object({ version: z.number(), rules: z.array(RuleSchema) });
export type RulesFile = z.infer<typeof RulesFileSchema>;

export interface Alert {
  id: string;
  ruleId: string;
  severity: 'info' | 'warning';
  title: string;
  message: string;
  /** מסך רלוונטי, בפורמט hash route */
  link: string;
  entityId: string | null;
}

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => (key in values ? String(values[key]) : ''));
}

const numParam = (rule: Rule, key: string, fallback: number): number => {
  const v = rule.params[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
};

export function describeMathIssue(issue: MathIssue): string {
  const n = (v: number) => v.toLocaleString('he-IL', { maximumFractionDigits: 2 });
  if (issue.kind === 'line') return `בשורה "${issue.description}" כמות כפול מחיר יוצא ${n(issue.expected)} ולא ${n(issue.actual)}`;
  if (issue.kind === 'subtotal') return `סכום השורות הוא ${n(issue.expected)} אבל סיכום הביניים הוא ${n(issue.actual)}`;
  return `הסכום הסופי צריך להיות ${n(issue.expected)} אבל כתוב ${n(issue.actual)}`;
}

const TERM_KEYS = ['installation', 'delivery', 'warranty'] as const;

function quoteAlerts(rule: Rule, quote: Quote, project: Project, today: string): Alert[] {
  const supplier = quote.supplier || 'ספק ללא שם';
  const base = { ruleId: rule.id, severity: rule.severity, title: rule.title, link: `#/quotes/${quote.id}`, entityId: quote.id };
  switch (rule.type) {
    case 'quoteMath': {
      const issues = checkQuoteMath(quote, project.settings.vatRate, numParam(rule, 'toleranceAbs', 1), numParam(rule, 'tolerancePct', 0.01));
      if (!issues.length) return [];
      const details = issues.slice(0, 3).map(describeMathIssue).join('; ');
      return [{ ...base, id: `${rule.id}:${quote.id}`, message: fill(rule.message, { supplier, details }) }];
    }
    case 'quoteNoVat':
      return quote.vatMode === 'unknown' ? [{ ...base, id: `${rule.id}:${quote.id}`, message: fill(rule.message, { supplier }) }] : [];
    case 'quoteExpired':
      return quote.validUntil && daysBetween(today, quote.validUntil) < 0
        ? [{ ...base, id: `${rule.id}:${quote.id}`, message: fill(rule.message, { supplier, date: formatDateHe(quote.validUntil) }) }]
        : [];
    case 'quoteMissingTerm': {
      const term = TERM_KEYS.find((t) => t === rule.params.term);
      if (!term || quote.terms[term]) return [];
      return [{ ...base, id: `${rule.id}:${quote.id}`, message: fill(rule.message, { supplier }) }];
    }
    default:
      return [];
  }
}

function referralSources(project: Project): { text: string; link: string; entityId: string }[] {
  const out: { text: string; link: string; entityId: string }[] = [];
  for (const q of project.quotes) {
    for (const l of q.lines) out.push({ text: l.description, link: `#/quotes/${q.id}`, entityId: `${q.id}:${l.id}` });
  }
  for (const t of project.tasks) if (!t.done) out.push({ text: t.title, link: '#/timeline', entityId: t.id });
  for (const d of project.decisions) out.push({ text: d.title, link: '#/decisions', entityId: d.id });
  for (const s of project.shopping) if (s.source !== 'auto') out.push({ text: s.name, link: '#/shopping', entityId: s.id });
  return out;
}

/** מילת מפתח נחשבת כשהיא מופיעה כמילה שלמה (עם תחיליות עבריות נפוצות), כדי ש"גז" לא יתפוס "ארגז". */
export function matchesKeyword(text: string, keyword: string): boolean {
  const escaped = keyword.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  if (!escaped) return false;
  const re = new RegExp(`(^|[^א-ת])[והבלמשכ]{0,2}${escaped}($|[^א-ת])`, 'u');
  return re.test(text);
}

/** מחשב את כל ההתראות הפעילות לפרויקט. today בפורמט YYYY-MM-DD. */
export function evaluateRules(project: Project, rules: Rule[], today: string): Alert[] {
  const alerts: Alert[] = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    switch (rule.type) {
      case 'quoteMath':
      case 'quoteNoVat':
      case 'quoteExpired':
      case 'quoteMissingTerm':
        for (const quote of project.quotes) alerts.push(...quoteAlerts(rule, quote, project, today));
        break;
      case 'itemFit': {
        const c = project.settings.constants;
        for (const room of project.rooms) {
          const doors = room.openings.filter((o) => o.kind === 'door' && o.width > 0).map((o) => o.width);
          const doorWidth = doors.length ? Math.max(...doors) : null;
          for (const item of room.items) {
            const result = fitCheck({
              itemWidth: item.width, itemDepth: item.depth, doorWidth, roomWidth: room.width, roomLength: room.length,
              clearance: c.fitClearance, doorSwing: c.doorSwing,
            });
            if (result.fits) continue;
            const parts: string[] = [];
            if (result.reasons.includes('door')) parts.push('הפתח צר מדי בשביל הפריט');
            if (result.reasons.includes('room')) parts.push('הפריט עמוק מדי ולא ישאיר מקום לפתיחת הדלת');
            alerts.push({
              id: `${rule.id}:${room.id}:${item.id}`, ruleId: rule.id, severity: rule.severity, title: rule.title,
              message: fill(rule.message, { item: item.name || 'פריט', room: room.name, details: parts.join(', ') }),
              link: '#/rooms', entityId: item.id,
            });
          }
        }
        break;
      }
      case 'proReferral': {
        const keywords = Array.isArray(rule.params.keywords) ? rule.params.keywords.filter((k): k is string => typeof k === 'string') : [];
        for (const source of referralSources(project)) {
          if (keywords.some((k) => matchesKeyword(source.text, k))) {
            alerts.push({
              id: `${rule.id}:${source.entityId}`, ruleId: rule.id, severity: rule.severity, title: rule.title,
              message: fill(rule.message, { text: source.text }), link: source.link, entityId: source.entityId,
            });
          }
        }
        break;
      }
      case 'warrantyEnding': {
        const windowDays = numParam(rule, 'days', 30);
        for (const w of project.warranties) {
          const end = warrantyEnd(w.purchaseDate, w.months);
          const days = daysBetween(today, end);
          if (days >= 0 && days <= windowDays) {
            alerts.push({
              id: `${rule.id}:${w.id}`, ruleId: rule.id, severity: rule.severity, title: rule.title,
              message: fill(rule.message, { item: w.item, date: formatDateHe(end), days }), link: '#/documents', entityId: w.id,
            });
          }
        }
        break;
      }
      case 'moveInSoon': {
        const date = project.profile.moveInDate;
        if (!date) break;
        const days = daysBetween(today, date);
        const open = project.tasks.filter((t) => !t.done).length;
        if (days >= 0 && days <= numParam(rule, 'days', 14) && open > 0) {
          alerts.push({
            id: rule.id, ruleId: rule.id, severity: rule.severity, title: rule.title,
            message: fill(rule.message, { days, count: open }), link: '#/timeline', entityId: null,
          });
        }
        break;
      }
    }
  }
  return alerts;
}

export function parseRulesFile(input: unknown): Rule[] {
  return RulesFileSchema.parse(input).rules;
}
