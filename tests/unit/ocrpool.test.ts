import { describe, expect, it } from 'vitest';
import { mapLimit, ocrPoolSize } from '../../src/parsers/browserEnv';

describe('מאגר מנועי הזיהוי', () => {
  it('מספר המנועים לפי ליבות וזיכרון, בין 1 ל-4', () => {
    expect(ocrPoolSize(1, 8)).toBe(1);
    expect(ocrPoolSize(2, 8)).toBe(1);
    expect(ocrPoolSize(4, 8)).toBe(3);
    expect(ocrPoolSize(8, 8)).toBe(4);
    expect(ocrPoolSize(16, 16)).toBe(4);
    // מכשיר עם מעט זיכרון: לכל היותר שניים
    expect(ocrPoolSize(8, 3)).toBe(2);
    expect(ocrPoolSize(8, 2)).toBe(2);
  });
  it('mapLimit: לא יותר מהמגבלה במקביל, והתוצאות בסדר המקורי', async () => {
    let active = 0;
    let peak = 0;
    const delays = [30, 5, 20, 1, 15, 8, 2];
    const out = await mapLimit(delays, 3, async (ms, i) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, ms));
      active -= 1;
      return i * 10;
    });
    expect(out).toEqual([0, 10, 20, 30, 40, 50, 60]);
    expect(peak).toBe(3);
  });
  it('mapLimit: רשימה ריקה ושגיאה', async () => {
    expect(await mapLimit([], 4, async () => 1)).toEqual([]);
    await expect(mapLimit([1, 2], 2, async (n) => {
      if (n === 2) throw new Error('נכשל');
      return n;
    })).rejects.toThrow('נכשל');
  });
});
