import { useRef, useState } from 'react';
import { startBundle, useBundleRun } from '../store/bundleRun';
import { go, notify } from '../ui/ui';

/** כפתור שפותח את בחירת הקבצים, מתחיל את בדיקת החבילה ועובר למסך הדוח. */
export function BundlePicker({ label = 'העלאת קבצים או קובץ zip', className = 'btn btn-primary' }: { label?: string; className?: string }) {
  const run = useBundleRun();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);

  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    setReading(true);
    try {
      const files = await Promise.all([...list].map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })));
      startBundle(files);
      go('bundle');
    } catch {
      notify('קריאת הקבצים נכשלה. נסו לבחור אותם שוב.', 'error');
    } finally {
      setReading(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <>
      <input ref={input} type="file" multiple className="visually-hidden" tabIndex={-1} aria-hidden="true" data-testid="bundle-files" onChange={(e) => void pick(e.target.files)} />
      <button type="button" className={className} disabled={run.running || reading} onClick={() => input.current?.click()}>
        <span aria-hidden="true">⇪ </span>{reading ? 'קוראים את הקבצים...' : run.running ? 'בדיקה של חבילה קודמת עדיין רצה' : label}
      </button>
    </>
  );
}
