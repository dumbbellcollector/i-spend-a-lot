import { useEffect, useId, useLayoutEffect, useRef, type ButtonHTMLAttributes, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { Lens } from '../glass/Lens';
import { reducedMotion, SPRINGS, tapOrigin, usePresence } from '../lib/motion';
import { useText } from '../lib/text';

/** 누른 자리에서 커지며 나오고, 닫으면 그 자리로 돌아간다. 머리 부분을 잡고 끌어내려서도 닫을 수 있다. */
export function Sheet({ title, onClose, children, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLDivElement>(null);
  const opening = useRef<Animation[]>([]);
  const away = useRef('');
  const drag = useRef<{ id: number; start: number; y: number; at: number; speed: number } | null>(null);
  const flung = useRef(false);
  const { closing, done } = usePresence();
  const id = useId();
  // 안쪽 입력칸의 자동 포커스(useEffect)보다 먼저 열려 있어야 한다
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    // 그냥 두면 브라우저가 첫 버튼(닫기)을 선택해 둔다
    panel.current!.focus({ preventScroll: true });
    const r = panel.current!.getBoundingClientRect();
    const from = tapOrigin();
    panel.current!.style.transformOrigin = from ? `${from.x - r.left}px ${from.y - r.top}px` : '50% 100%';
    away.current = from ? 'scale(0.35)' : 'translateY(50%)';
    if (!reducedMotion()) {
      opening.current = [
        panel.current!.animate([{ transform: away.current }, { transform: 'none' }], SPRINGS.snappy),
        panel.current!.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 140, easing: 'ease-out' }),
        dim.current!.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' }),
      ];
    }
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    if (!closing) return;
    const [dialog, p, d] = [ref.current!, panel.current!, dim.current!];
    // 나가는 동안에도 뒤 화면을 바로 만질 수 있게 창은 먼저 닫고 모습만 남긴다
    dialog.close();
    dialog.inert = true;
    dialog.setAttribute('open', '');
    if (reducedMotion()) return done();
    // 열리는 도중에 닫아도 지금 모습에서 이어서 움직인다
    const now = getComputedStyle(p);
    const from = { transform: now.transform, opacity: now.opacity, translate: now.translate };
    const dimmed = getComputedStyle(d).opacity;
    opening.current.forEach((a) => a.cancel());
    const to = flung.current
      ? { ...from, translate: `0 ${p.offsetHeight + 60}px` }
      : { transform: away.current, opacity: 0, translate: from.translate };
    const out = p.animate([from, to], { duration: 280, easing: flung.current ? 'cubic-bezier(0.2, 0.6, 0.35, 1)' : 'cubic-bezier(0.32, 0, 0.3, 1)', fill: 'forwards' });
    d.animate([{ opacity: dimmed }, { opacity: 0 }], { duration: 240, easing: 'ease-out', fill: 'forwards' });
    out.onfinish = done;
  }, [closing, done]);

  const move = (e: PointerEvent) => {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    const raw = e.clientY - g.start;
    const now = performance.now();
    if (now > g.at) g.speed = (raw - g.y) / (now - g.at);
    [g.y, g.at] = [raw, now];
    // 위로는 고무줄처럼 조금만 따라온다
    const y = raw > 0 ? raw : raw / (1 - raw / 40);
    panel.current!.style.translate = `0 ${y}px`;
    dim.current!.style.opacity = String(1 - Math.min(1, Math.max(0, y) / panel.current!.offsetHeight));
  };
  const release = (e: PointerEvent) => {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    drag.current = null;
    const speed = performance.now() - g.at < 80 ? g.speed : 0;
    if (e.type === 'pointerup' && (g.y + speed * 180 > panel.current!.offsetHeight * 0.4)) {
      flung.current = true;
      return onClose();
    }
    const [y, o] = [panel.current!.style.translate, dim.current!.style.opacity];
    panel.current!.style.translate = '';
    dim.current!.style.opacity = '';
    if (!y || reducedMotion()) return;
    panel.current!.animate([{ translate: y }, { translate: '0 0' }], SPRINGS.snappy);
    dim.current!.animate([{ opacity: o }, { opacity: 1 }], 200);
  };

  return createPortal(
    <dialog ref={ref} className="sheet" aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div ref={dim} className="sheet-dim touch-none" onClick={onClose} />
      <div ref={panel} tabIndex={-1} className="glass-thick outline-none relative isolate mx-2 mb-[max(0.5rem,env(safe-area-inset-bottom))] flex max-h-[calc(100%-2rem)] w-full max-w-md flex-col overflow-hidden rounded-[34px]">
        <Lens kind="thick" />
        <header
          className="touch-none select-none"
          onPointerDown={(e) => {
            if (!e.isPrimary || (e.target as Element).closest('button')) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { id: e.pointerId, start: e.clientY, y: 0, at: performance.now(), speed: 0 };
          }}
          onPointerMove={move} onPointerUp={release} onPointerCancel={release}
        >
          <span aria-hidden className="mx-auto mt-1.5 block h-1 w-9 rounded-full bg-faint opacity-40 sm:hidden" />
          <div className="flex items-center justify-between gap-2 pl-6 pr-3 pt-1 sm:pt-3">
            <h2 id={id} className="text-xl font-bold tracking-tight">{title}</h2>
            <button type="button" onClick={onClose} aria-label="닫기" className="press grid size-11 place-items-center rounded-full bg-fill text-sub">
              <X className="size-5" />
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overflow-x-hidden overscroll-contain px-6 pb-4 pt-2">{children}</div>
        {footer && <footer className="flex touch-none gap-2 px-4 pb-4 pt-2">{footer}</footer>}
      </div>
    </dialog>,
    document.body,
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
    <div role="radiogroup" aria-label={label} className="relative isolate flex rounded-full bg-fill p-1">
      <span aria-hidden className="glide glass absolute inset-y-1 left-1 -z-10 rounded-full"
        style={{ width: `calc((100% - 0.5rem) / ${options.length})`, translate: `${options.findIndex((o) => o.value === value) * 100}% 0` } as CSSProperties} />
      {options.map((o) => (
        <button
          key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={`min-h-10 min-w-0 flex-1 rounded-full px-2 text-[15px] transition-colors duration-200 ${value === o.value ? 'font-semibold text-ink' : 'text-sub'}`}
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
      <span className={`flex h-7 w-15 rounded-full p-0.5 transition-colors duration-250 ${checked ? 'bg-accent' : 'bg-faint'}`}>
        <span className={`glide h-6 w-9 rounded-full bg-white shadow-sm ${checked ? 'translate-x-5' : ''}`} />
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
