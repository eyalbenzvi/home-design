import { describe, expect, it } from 'vitest';
import { layoutAlerts } from '../../src/lib/alerts';
import { createEmptyProject, ITEM_EXTRA, RoomSchema } from '../../src/lib/schema';

const project = (items: object[], extra: object = {}) => {
  const p = createEmptyProject();
  p.rooms = [RoomSchema.parse({ id: 'r1', name: 'חדר שינה', width: 3.4, length: 3.8, openings: [{ id: 'd1', kind: 'door', width: 0.8, height: 2.05, wall: 's', offset: 1.3 }], items, ...extra })];
  return p;
};

describe('התראות על סידור הרהיטים במסך הבית', () => {
  it('חדר בלי רהיטים או עם סידור תקין: אין התראה', () => {
    expect(layoutAlerts(project([]))).toEqual([]);
    expect(layoutAlerts(project([{ ...ITEM_EXTRA, id: 'i1', name: 'מיטה זוגית', width: 1.6, depth: 2, x: 2.6, y: 1 }]))).toEqual([]);
  });
  it('שני רהיטים באותו מקום: התראה אחת עם קישור לסידור החדר', () => {
    const alerts = layoutAlerts(project([
      { ...ITEM_EXTRA, id: 'i1', name: 'מיטה זוגית', width: 1.6, depth: 2, x: 2.6, y: 1 },
      { ...ITEM_EXTRA, id: 'i2', name: 'ארון בגדים', width: 2, depth: 0.6, x: 2.4, y: 1 },
    ]));
    expect(alerts).toHaveLength(1);
    expect(alerts[0].link).toBe('#/view3d/r1');
    expect(alerts[0].title).toBe('חדר שינה: בעיה בסידור הרהיטים');
    expect(alerts[0].message).toContain('תופסים את אותו מקום');
  });
  it('חדר בלי מידות לא נבדק', () => {
    expect(layoutAlerts(project([{ ...ITEM_EXTRA, id: 'i1', name: 'ארון', width: 9, depth: 0.6, x: 1, y: 1 }], { width: null }))).toEqual([]);
  });
});
