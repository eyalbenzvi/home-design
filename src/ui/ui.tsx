// רכיבי ממשק משותפים: שדות, חלון אישור, הודעות, וניווט לפי hash.
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

// ---------- ניווט ----------

const subscribeHash = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};
const readHash = () => window.location.hash.replace(/^#\/?/, '');

/** מחזיר את חלקי הנתיב: "#/quotes/abc" → ["quotes", "abc"]. */
export function useRoute(): string[] {
  const hash = useSyncExternalStore(subscribeHash, readHash);
  return hash.split('/').filter(Boolean).map(decodeURIComponent);
}

export function go(path: string): void {
  window.location.hash = path.startsWith('#') ? path : `#/${path.replace(/^\//, '')}`;
}

// ---------- הודעות וחלון אישור ----------

export interface Toast { id: number; text: string; kind: 'ok' | 'error' }
interface DialogRequest {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  danger: boolean;
  resolve: (ok: boolean) => void;
}

let toasts: Toast[] = [];
let dialog: DialogRequest | null = null;
let toastId = 0;
const uiListeners = new Set<() => void>();
const emit = () => uiListeners.forEach((l) => l());
const subscribeUi = (l: () => void) => {
  uiListeners.add(l);
  return () => uiListeners.delete(l);
};

export function notify(text: string, kind: Toast['kind'] = 'ok'): void {
  toastId += 1;
  const id = toastId;
  toasts = [...toasts, { id, text, kind }];
  emit();
  setTimeout(() => dismissToast(id), kind === 'error' ? 12_000 : 5_000);
}

function dismissToast(id: number): void {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export function confirmDialog(opts: { title: string; message: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    dialog = {
      title: opts.title,
      message: opts.message,
      confirmLabel: opts.confirmLabel ?? 'אישור',
      cancelLabel: opts.cancelLabel ?? 'ביטול',
      danger: opts.danger ?? false,
      resolve,
    };
    emit();
  });
}

export function UiLayer() {
  const currentToasts = useSyncExternalStore(subscribeUi, () => toasts);
  const currentDialog = useSyncExternalStore(subscribeUi, () => dialog);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descId = useId();

  const close = (ok: boolean) => {
    currentDialog?.resolve(ok);
    dialog = null;
    emit();
  };

  useEffect(() => {
    if (!currentDialog) return;
    const previous = document.activeElement as HTMLElement | null;
    confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDialog]);

  return (
    <>
      <div className="toasts" role="status" aria-live="polite">
        {currentToasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            <span>{t.text}</span>
            <button type="button" className="btn-plain" onClick={() => dismissToast(t.id)} aria-label="סגירת ההודעה">✕</button>
          </div>
        ))}
      </div>
      {currentDialog && (
        <div className="overlay">
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descId}>
            <h2 id={titleId}>{currentDialog.title}</h2>
            <p id={descId}>{currentDialog.message}</p>
            <div className="row end">
              <button type="button" className="btn" onClick={() => close(false)}>{currentDialog.cancelLabel}</button>
              <button type="button" ref={confirmRef} className={currentDialog.danger ? 'btn btn-danger' : 'btn btn-primary'} onClick={() => close(true)}>
                {currentDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ---------- שדות ----------

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={`field ${className ?? ''}`}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {hint && <small>{hint}</small>}
    </div>
  );
}

export function TextField(props: { label: string; value: string; onChange: (v: string) => void; hint?: string; type?: string; placeholder?: string; className?: string }) {
  return (
    <Field label={props.label} hint={props.hint} className={props.className}>
      {(id) => (
        <input id={id} type={props.type ?? 'text'} value={props.value} placeholder={props.placeholder} onChange={(e) => props.onChange(e.target.value)} dir={props.type === 'url' ? 'ltr' : undefined} />
      )}
    </Field>
  );
}

const toText = (v: number | null) => (v === null || !Number.isFinite(v) ? '' : String(v));
export function parseDecimal(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!t || !/^-?\d*\.?\d*$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** שדה מספר עשרוני. מקבל גם פסיק כמפריד עשרוני, ומחזיר null כשהשדה ריק. */
export function NumField(props: { label: string; value: number | null; onChange: (v: number | null) => void; hint?: string; suffix?: string; className?: string }) {
  const [text, setText] = useState(toText(props.value));
  const [lastValue, setLastValue] = useState(props.value);
  if (props.value !== lastValue) {
    setLastValue(props.value);
    if (parseDecimal(text) !== props.value) setText(toText(props.value));
  }
  return (
    <Field label={props.suffix ? `${props.label} (${props.suffix})` : props.label} hint={props.hint} className={props.className}>
      {(id) => (
        <input
          id={id}
          type="text"
          inputMode="decimal"
          dir="ltr"
          className="num"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const n = parseDecimal(e.target.value);
            if (n !== props.value) {
              setLastValue(n);
              props.onChange(n);
            }
          }}
        />
      )}
    </Field>
  );
}

export function SelectField(props: { label: string; value: string; onChange: (v: string) => void; options: readonly (string | { value: string; label: string })[]; className?: string }) {
  return (
    <Field label={props.label} className={props.className}>
      {(id) => (
        <select id={id} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
          {props.options.map((o) => {
            const opt = typeof o === 'string' ? { value: o, label: o } : o;
            return <option key={opt.value} value={opt.value}>{opt.label}</option>;
          })}
        </select>
      )}
    </Field>
  );
}

export function Check(props: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="check">
      <input id={id} type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <label htmlFor={id}>{props.label}</label>
    </div>
  );
}

/** כפתור שפותח בחירת קובץ ומחזיר את התוכן. */
export function FileButton(props: { label: string; accept?: string; capture?: boolean; className?: string; onFile: (name: string, data: Uint8Array, file: File) => void; testId?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <>
      <input
        ref={ref}
        id={id}
        type="file"
        className="visually-hidden"
        tabIndex={-1}
        aria-label={props.label}
        accept={props.accept}
        capture={props.capture ? 'environment' : undefined}
        data-testid={props.testId}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          props.onFile(file.name, new Uint8Array(await file.arrayBuffer()), file);
        }}
      />
      <button type="button" className={props.className ?? 'btn'} onClick={() => ref.current?.click()}>{props.label}</button>
    </>
  );
}

export function download(name: string, data: Uint8Array | string, mime: string): void {
  const blob = new Blob([data as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function Page({ title, intro, children, actions }: { title: string; intro?: string; children: ReactNode; actions?: ReactNode }) {
  useEffect(() => {
    document.title = `${title} | הבית שלנו`;
  }, [title]);
  return (
    <section className="page">
      <div className="page-head">
        <h1>{title}</h1>
        {actions && <div className="row">{actions}</div>}
      </div>
      {intro && <p className="intro">{intro}</p>}
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}
