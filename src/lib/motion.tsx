import { createContext, Fragment, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/*
 * 앱의 모든 움직임이 쓰는 스프링. 여기서 한 번 계산해 CSS 변수로도 내보낸다.
 * duration은 느껴지는 길이(초), bounce는 튕기는 정도(0이면 튕기지 않는다). SwiftUI의 .spring(duration:bounce:)과 같은 뜻이다.
 */
function spring(duration: number, bounce: number) {
  const w = (2 * Math.PI) / duration;
  const z = 1 - bounce;
  const wd = w * Math.sqrt(1 - z * z);
  const at = (t: number) => 1 - Math.exp(-z * w * t) * (z < 1 ? Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t) : 1 + w * t);
  const total = (z < 1 ? 7 : 9.2) / (z * w);
  const points = Array.from({ length: 41 }, (_, i) => (i === 40 ? 1 : at((total * i) / 40)).toFixed(4));
  const smooth = CSS.supports('transition-timing-function', 'linear(0, 1)');
  return { duration: Math.round(total * 1000), easing: smooth ? `linear(${points.join()})` : 'cubic-bezier(0.2, 0.9, 0.25, 1)' };
}
export const SPRINGS = {
  /** 화면과 시트: 튕기지 않고 미끄러져 멈춘다 */
  smooth: spring(0.42, 0),
  /** 시트가 열릴 때, 스위치와 선택 막대 */
  snappy: spring(0.36, 0.16),
  /** 눌렀다 뗀 버튼 */
  bouncy: spring(0.38, 0.38),
};
for (const [name, s] of Object.entries(SPRINGS)) {
  document.documentElement.style.setProperty(`--${name}`, s.easing);
  document.documentElement.style.setProperty(`--${name}-t`, `${s.duration}ms`);
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const scrollBehavior = (): ScrollBehavior => (reducedMotion() ? 'auto' : 'smooth');

/** 방금 누른 버튼의 한가운데. 시트가 여기서 나와 여기로 돌아간다. */
let tapped: { x: number; y: number; at: number } | null = null;
document.addEventListener('click', (e) => {
  const r = (e.target as Element).closest?.('button')?.getBoundingClientRect();
  if (r) tapped = { x: r.left + r.width / 2, y: r.top + r.height / 2, at: performance.now() };
}, true);
// 키보드로 조작하는 동안에만 선택 테두리를 보여준다 (index.css)
document.addEventListener('keydown', (e) => { if (e.key === 'Tab') document.documentElement.dataset.keyboard = ''; }, true);
document.addEventListener('pointerdown', () => { delete document.documentElement.dataset.keyboard; }, true);
export const tapOrigin = () => (tapped && performance.now() - tapped.at < 400 ? tapped : null);

const PresenceContext = createContext<{ closing: boolean; done: () => void }>({ closing: false, done: () => {} });
/** closing이 되면 나가는 움직임을 보여준 뒤 done을 부른다 */
export const usePresence = () => useContext(PresenceContext);

/** 자식이 없어져도 나가는 움직임이 끝날 때까지 마지막 모습을 남겨 둔다 */
export function Presence({ children }: { children: ReactNode }) {
  const open = !!children;
  const [state, setState] = useState({ open, key: 0, held: open });
  // 닫히는 중에 다시 열려도 새것으로 시작한다
  if (open !== state.open) setState({ open, key: open ? state.key + 1 : state.key, held: true });
  const last = useRef<ReactNode>(null);
  useLayoutEffect(() => { if (open) last.current = children; });
  const { key } = state;
  const done = useCallback(() => setState((s) => (s.key === key && !s.open ? { ...s, held: false } : s)), [key]);
  if (!open && !state.held) return null;
  return <PresenceContext value={{ closing: !open, done }}><Fragment key={key}>{open ? children : last.current}</Fragment></PresenceContext>;
}

/** 탭 화면. 새 화면이 이전 화면 위로 겹쳐 나타난다. 이전 화면은 마지막 모습 그대로 멈춰 있다가 치워진다. */
export function Screens({ index, children }: { index: number; children: ReactNode }) {
  const [list, setList] = useState([{ key: 0, index, from: 0 }]);
  const top = list[list.length - 1];
  if (top.index !== index) setList([...list, { key: top.key + 1, index, from: Math.sign(index - top.index) }]);
  const frozen = useRef(new Map<number, ReactNode>());
  useLayoutEffect(() => { frozen.current.set(top.key, children); });
  const settle = useCallback((key: number) => {
    setList((l) => (l[0].key < key ? l.filter((s) => s.key >= key) : l));
    for (const k of frozen.current.keys()) if (k < key) frozen.current.delete(k);
  }, []);
  return list.map((s) => (
    <Screen key={s.key} id={s.key} from={s.from} leaving={s !== top} onSettled={settle}>{s === top ? children : frozen.current.get(s.key)}</Screen>
  ));
}

function Screen({ id, from, leaving, onSettled, children }: { id: number; from: number; leaving: boolean; onSettled: (key: number) => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!from) return;
    if (reducedMotion()) return onSettled(id);
    const el = ref.current!;
    // 두 화면의 글자가 겹쳐 보이는 시간은 짧게, 미끄러짐은 끝까지 부드럽게
    const fade = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
    const slide = el.animate([{ transform: `translateX(${from * 28}px)` }, { transform: 'none' }], SPRINGS.smooth);
    slide.onfinish = () => onSettled(id);
    return () => { fade.cancel(); slide.cancel(); };
  }, [id, from, onSettled]);
  return <div ref={ref} data-screen inert={leaving} data-leaving={leaving || undefined} className="absolute inset-0 flex flex-col bg-bg">{children}</div>;
}
