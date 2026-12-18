import { readFileSync } from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { archiveFileName, buildArchive, readArchive } from '../../src/lib/archive';
import { createEmptyProject, FORMAT_VERSION, parseProject, UserError, type Project, ITEM_EXTRA, OPENING_EXTRA } from '../../src/lib/schema';
import { addTemplateTasks } from '../../src/lib/taskTemplate';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../fixtures/projects/${name}`, import.meta.url)));

function fullProject(): { project: Project; files: Map<string, Uint8Array> } {
  const project = createEmptyProject(new Date('2026-12-01T08:00:00Z'));
  project.settings = { ...project.settings, projectName: 'בית לדוגמה', familyNames: ['הורה א', 'הורה ב', 'ילד'], vatRate: 0.18 };
  project.profile = { homeType: 'בית משופץ', area: 96.5, ceilingHeight: 2.7, renovated: true, renovationWorks: ['צבע', 'ריצוף'], renovationNotes: 'החלפת דלתות', completed: true, moveInDate: '2027-03-01' };
  project.rooms = [{
    id: 'room_1', name: 'סלון', type: 'סלון', width: 4.2, length: 5.1, polygon: [{ x: 0, y: 0 }, { x: 4.2, y: 0 }, { x: 4.2, y: 5.1 }], height: 2.8, status: 'planning',
    openings: [{ id: 'o1', kind: 'door', width: 0.9, height: 2.05, wall: null, ...OPENING_EXTRA }, { id: 'o2', kind: 'window', width: 1.8, height: 1.2, wall: 'e', ...OPENING_EXTRA }],
    items: [{ id: 'i1', name: 'ספה', width: 0.95, depth: 2.2, ...ITEM_EXTRA }], needs: { paint: true, flooring: true, curtains: false }, notes: 'קיר מזרחי לח',
    finish: { floor: 'parquet', wall: 'sage' }, plan: { x: 1.5, y: 0, sheet: 'plan.pdf#1' },
  }];
  project.measurements = [{ id: 'm1', label: 'רוחב קיר', meters: 4.213, method: 'camera', reference: 'כרטיס אשראי', roomId: 'room_1', createdAt: '2026-12-02T10:00:00.000Z' }];
  project.decisions = [{
    id: 'd1', title: 'ספה לסלון', roomId: 'room_1', category: 'ריהוט',
    options: [{ id: 'op1', name: 'ספה אפורה', price: 4500, link: 'https://example.com/a', imageFileId: 'file_img' }, { id: 'op2', name: 'ספה כחולה', price: 5200.5, link: '', imageFileId: null }],
    votes: [{ name: 'הורה א', optionId: 'op1' }, { name: 'אורח', optionId: 'op2' }], chosenOptionId: 'op1', shoppingItemId: 's1',
  }];
  project.shopping = [{ id: 's1', name: 'ספה לסלון: ספה אפורה', qty: 1, unit: "יח'", roomId: 'room_1', category: 'ריהוט', price: 4500, done: false, source: 'decision', autoKey: null, edited: false, note: '' }];
  project.quotes = [{
    id: 'q1', supplier: 'נגריית הדוגמה בע"מ', date: '2026-12-01', validUntil: '2030-12-31', vatMode: 'excluded',
    lines: [{ id: 'l1', description: 'ארון', qty: 1, unitPrice: 4200, total: 4200, confidence: 0.93, needsReview: false }],
    subtotal: 4200, discount: null, vatAmount: 756, total: 4956, terms: { installation: true, delivery: false, warranty: true }, fileId: 'file_pdf', notes: '', source: 'file', createdAt: '2026-12-03T00:00:00.000Z',
  }];
  project.tasks = addTemplateTasks([], '2027-03-01', (() => { let i = 0; return () => `task_${(i += 1)}`; })());
  project.documents = [{ id: 'doc1', name: 'קבלה על מקרר', type: 'קבלה', fileId: 'file_pdf', addedAt: '2026-12-04T00:00:00.000Z', notes: '' }];
  project.warranties = [{ id: 'w1', item: 'מקרר', supplier: 'חשמל לדוגמה', purchaseDate: '2026-11-20', months: 36, documentId: 'doc1' }];
  project.files = [
    { id: 'file_pdf', name: 'quote.pdf', mime: 'application/pdf', size: 5, missing: false },
    { id: 'file_img', name: 'ספה.png', mime: 'image/png', size: 300, missing: false },
  ];
  const files = new Map<string, Uint8Array>([
    ['file_pdf', new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])],
    ['file_img', Uint8Array.from({ length: 300 }, (_, i) => (i * 7) % 256)],
  ]);
  return { project, files };
}

describe('שמירה וטעינה של .homeproj', () => {
  it('שמירה ואז טעינה מחזירות בדיוק את אותו מצב, כולל הקבצים', () => {
    const { project, files } = fullProject();
    const loaded = readArchive(buildArchive(project, files));
    expect(loaded.project).toEqual(project);
    expect(loaded.files).toEqual(files);
    expect(loaded.warnings).toEqual([]);
  });

  it('סבב שני (שמירה של מה שנטען) נשאר זהה', () => {
    const { project, files } = fullProject();
    const once = readArchive(buildArchive(project, files));
    const twice = readArchive(buildArchive(once.project, once.files));
    expect(twice.project).toEqual(project);
    expect(twice.files).toEqual(files);
  });

  it('פרויקט ריק עובר סבב שלם', () => {
    const project = createEmptyProject();
    const loaded = readArchive(buildArchive(project, new Map()));
    expect(loaded.project).toEqual(project);
    expect(loaded.files.size).toBe(0);
  });

  it('הארכיון הוא ZIP עם project.json ותיקיית files/', () => {
    const { project, files } = fullProject();
    const entries = unzipSync(buildArchive(project, files));
    expect(Object.keys(entries).sort()).toEqual(['files/file_img', 'files/file_pdf', 'project.json']);
    expect(JSON.parse(strFromU8(entries['project.json'])).formatVersion).toBe(FORMAT_VERSION);
    expect(Object.keys(unzipSync(buildArchive(createEmptyProject(), new Map())))).toContain('files/');
  });

  it('שם הקובץ כולל את שם הפרויקט והתאריך, בלי תווים אסורים', () => {
    const { project } = fullProject();
    project.settings.projectName = 'בית: "שלנו" / 2027?';
    expect(archiveFileName(project, new Date('2026-12-18T12:00:00Z'))).toBe('בית שלנו 2027 2026-12-18.homeproj');
  });
});

describe('קבצים בעייתיים', () => {
  const fails = (data: Uint8Array, code: string, text: string) => {
    let error: unknown;
    try {
      readArchive(data);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(UserError);
    expect((error as UserError).code).toBe(code);
    expect((error as UserError).message).toContain(text);
  };

  it('קובץ פגום (לא ZIP)', () => fails(fixture('corrupt.homeproj'), 'corrupt', 'פגום'));
  it('קובץ ריק', () => fails(new Uint8Array(0), 'empty', 'ריק'));
  it('זבל אקראי', () => fails(Uint8Array.from({ length: 500 }, (_, i) => (i * 31) % 251), 'corrupt', 'פגום'));
  it('ZIP בלי project.json', () => fails(fixture('no-project-json.homeproj'), 'corrupt', 'project.json'));
  it('project.json שאינו JSON', () => fails(zipSync({ 'project.json': strToU8('{לא json') }), 'corrupt', 'project.json'));
  it('גרסה לא נתמכת (חדשה מדי)', () => fails(fixture('future-version.homeproj'), 'unsupported-version', 'גרסה חדשה יותר'));
  it('בלי מספר גרסה', () => fails(zipSync({ 'project.json': strToU8('{"rooms":[]}') }), 'corrupt', 'formatVersion'));
  it('סכמה לא תקינה, עם שם השדה הבעייתי', () => fails(fixture('invalid-schema.homeproj'), 'invalid', 'rooms'));
  it('ארכיון קטוע באמצע', () => {
    const { project, files } = fullProject();
    const data = buildArchive(project, files);
    fails(data.subarray(0, Math.floor(data.length / 2)), 'corrupt', 'פגום');
  });

  it('קובץ בלי תיקיית files/: הפרויקט נטען עם הודעה ברורה והקבצים מסומנים כחסרים', () => {
    const loaded = readArchive(fixture('no-files-dir.homeproj'));
    expect(loaded.project.settings.projectName).toBe('בלי קבצים');
    expect(loaded.warnings).toHaveLength(1);
    expect(loaded.warnings[0]).toContain('חסרה תיקיית files/');
    expect(loaded.project.files[0].missing).toBe(true);
    expect(loaded.files.size).toBe(0);
  });

  it('קובץ מצורף אחד חסר מתוך שניים', () => {
    const { project, files } = fullProject();
    files.delete('file_img');
    const loaded = readArchive(buildArchive(project, files));
    expect(loaded.warnings[0]).toContain('1 קבצים מצורפים חסרים');
    expect(loaded.project.files.map((f) => f.missing)).toEqual([false, true]);
  });
});

describe('מיגרציה לפי formatVersion', () => {
  it('קובץ בגרסה 1 עובר מיגרציה לגרסה הנוכחית', () => {
    const { project, warnings } = readArchive(fixture('v1-legacy.homeproj'));
    expect(warnings).toEqual([]);
    expect(project.formatVersion).toBe(FORMAT_VERSION);
    expect(project.settings.vatRate).toBe(0.18); // בגרסה 1 נשמר 18
    expect(project.settings.constants.tileBoxArea).toBe(1.44);
    expect(project.settings.familyNames).toEqual(['הורה א', 'הורה ב']);
    expect(project.rooms[0]).toMatchObject({ name: 'סלון', width: 4.2, length: 5.1, openings: [], status: 'planning' });
    expect(project.warranties).toEqual([]);
  });
  it('parseProject דוחה קלט שאינו אובייקט', () => {
    for (const bad of [null, 5, 'x', []]) expect(() => parseProject(bad)).toThrow(UserError);
  });
  it('מספר גרסה לא תקין נדחה', () => {
    for (const v of [0, -1, 1.5, '2']) expect(() => parseProject({ formatVersion: v })).toThrow(UserError);
  });
});
