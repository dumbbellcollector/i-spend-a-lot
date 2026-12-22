import { useEffect, useId, useLayoutEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Lens } from '../glass/Lens';
import { useText } from '../lib/text';

export function Sheet({ title, onClose, children, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  // 안쪽 입력칸의 자동 포커스(useEffect)보다 먼저 열려 있어야 한다
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={id}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="glass-thick relative isolate mx-2 mb-[max(0.5rem,env(safe-area-inset-bottom))] flex max-h-[calc(100%-2rem)] w-full max-w-md flex-col overflow-hidden rounded-[34px]">
        <Lens kind="thick" />
        <header className="flex items-center justify-between gap-2 pl-6 pr-3 pt-3">
          <h2 id={id} className="text-xl font-bold tracking-tight">{title}</h2>
          <button type="button" onClick={onClose} aria-label="닫기" className="press grid size-11 place-items-center rounded-full bg-fill text-sub">
            <X className="size-5" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-4 pt-2">{children}</div>
        {footer && <footer className="flex gap-2 px-4 pb-4 pt-2">{footer}</footer>}
      </div>
    </dialog>
  );
}

type Tone = 'primary' | 'plain' | 'danger' | 'dangerSoft';
const TONES: Record<Tone, string> = {
  primary: 'bg-accent text-on-accent',
  plain: 'bg-fill text-ink',
  danger: 'bg-neg text-on-neg',
  dangerSoft: 'bg-neg-soft text-neg',
};
export function Button({ tone = 'plain', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone }) {
  return <button type="button" {...props} className={`press min-h-13 rounded-full px-5 font-semibold ${TONES[tone]} ${className}`} />;
}

export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-full bg-fill p-1">
      {options.map((o) => (
        <button
          key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={`min-h-10 flex-1 rounded-full px-2 text-[15px] ${value === o.value ? 'glass font-semibold text-ink' : 'text-sub'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={onChange} className="grid h-11 w-17 shrink-0 place-items-center">
      <span className={`flex h-7 w-15 rounded-full p-0.5 transition-colors ${checked ? 'justify-end bg-accent' : 'justify-start bg-faint'}`}>
        <span className="h-6 w-9 rounded-full bg-white shadow-sm" />
      </span>
    </button>
  );
}

export function AmountInput({ value, onChange, label, autoFocus, allowNegative }: {
  value: number | null; onChange: (v: number | null) => void; label: string; autoFocus?: boolean; allowNegative?: boolean;
}) {
  const { unit } = useText();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!autoFocus) return;
    ref.current?.focus();
    ref.current?.select();
  }, [autoFocus]);
  const negative = value !== null && value < 0;
  return (
    <div>
      <label className="block text-sm text-sub">
        {label}
        <span className="mt-1 flex items-baseline gap-1 border-b-2 border-line pb-1 text-[32px] font-bold text-ink focus-within:border-accent">
          {negative && <span>−</span>}
          <input
            ref={ref} type="text" inputMode="numeric" autoComplete="off" placeholder="0"
            value={value === null ? '' : Math.abs(value).toLocaleString('ko-KR')}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, '').slice(0, 12);
              onChange(digits ? Number(digits) * (negative ? -1 : 1) : null);
            }}
            className="w-full min-w-0 bg-transparent outline-none placeholder:text-faint"
          />
          <span className="shrink-0 text-xl font-semibold">{unit}</span>
        </span>
      </label>
      {allowNegative && !!value && (
        <button type="button" onClick={() => onChange(-value)} className="min-h-11 text-sm text-accent">
          {negative ? '플러스 잔고로 바꾸기' : '마이너스 통장이면 누르세요'}
        </button>
      )}
    </div>
  );
}

export const inputClass = 'min-h-12 w-full min-w-0 rounded-2xl bg-fill px-4 text-ink outline-none focus:ring-2 focus:ring-accent';
