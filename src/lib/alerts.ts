import { toISODate } from './calc';
import { checkLayout } from './layoutCheck';
import { evaluateRules, type Alert } from './rules';
import { layoutOpenings, placeFurniture, roomBox } from './scene3d';
import type { Project } from './schema';
import type { AppState } from '../store/store';

/** חדרים שבסידור הרהיטים שלהם נמצאה בעיה של ממש (לא טיפ): התראה אחת לכל חדר. */
export function layoutAlerts(project: Project): Alert[] {
  const defaultHeight = project.profile.ceilingHeight || project.settings.constants.ceilingHeight;
  const alerts: Alert[] = [];
  for (const room of project.rooms) {
    if (!room.items.length) continue;
    const box = roomBox(room, defaultHeight);
    if (box.approx) continue;
    const openings = layoutOpenings(room, box);
    const errors = checkLayout(box, openings, placeFurniture(room, box, openings), { accessible: project.settings.accessible }).filter((i) => i.level === 'error');
    if (!errors.length) continue;
    alerts.push({
      id: `layout-${room.id}`,
      ruleId: 'layout',
      severity: 'warning',
      title: `${room.name}: בעיה בסידור הרהיטים`,
      message: errors.length === 1 ? `${errors[0].title}.` : `${errors[0].title}, ועוד ${errors.length - 1}.`,
      link: `#/view3d/${room.id}`,
      entityId: room.id,
    });
  }
  return alerts;
}

export function currentAlerts(state: Pick<AppState, 'project' | 'rules'>, today = toISODate(new Date())): Alert[] {
  return [...evaluateRules(state.project, state.rules, today), ...layoutAlerts(state.project)];
}
