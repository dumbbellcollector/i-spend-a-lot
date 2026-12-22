import { memo, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { addMonths, differenceInCalendarMonths, eachDayOfInterval, endOfMonth, parseISO, startOfMonth } from 'date-fns';
import type { Day } from '../types';
import { dayKey } from '../lib/ledger';
import { compact, dateLabel, useText } from '../lib/text';

export interface CalendarHandle {
  goTo(day: string): void;
}

interface Props {
  days: Map<string, Day>;
  today: string;
  selected: string;
  onSelect: (day: string) => void;
  /** 오늘이 있는 달을 0으로 본 표시 범위 */
  range: { from: number; to: number };
  onExtend: (r: { from: number; to: number }) => void;
  ref?: Ref<CalendarHandle>;
}

export const MAX_MONTHS_AHEAD = 36;

export function Calendar({ days, today, selected, onSelect, range, onExtend, ref }: Props) {
  const { t } = useText();
  const scroller = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const oldHeight = useRef<number | null>(null);
  const [target, setTarget] = useState<{ day: string } | null>(null);
  const current = startOfMonth(parseISO(today));

  // 끝에 가까워지면 다음 달들을 이어 붙인다
  useEffect(() => {
    const io = new IntersectionObserver(
      ([e]) => e.isIntersecting && range.to < MAX_MONTHS_AHEAD && onExtend({ ...range, to: Math.min(MAX_MONTHS_AHEAD, range.to + 3) }),
      { root: scroller.current, rootMargin: '800px' },
    );
    io.observe(sentinel.current!);
    return () => io.disconnect();
  }, [range, onExtend]);

  // 위에 지난달을 붙여도 보고 있던 자리가 밀리지 않게 한다
  useLayoutEffect(() => {
    const el = scroller.current!;
    if (oldHeight.current !== null) el.scrollTop += el.scrollHeight - oldHeight.current;
    oldHeight.current = null;
  }, [range.from]);

  useEffect(() => {
    if (!target) return;
    document.getElementById(`day-${target.day}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [target]);

  useImperativeHandle(ref, () => ({
    goTo(day) {
      const m = differenceInCalendarMonths(parseISO(day), current);
      if (m < range.from || m > range.to) onExtend({ from: Math.min(m, range.from), to: Math.max(m, range.to) });
      setTarget({ day });
    },
  }));

  const months = Array.from({ length: range.to - range.from + 1 }, (_, i) => addMonths(current, range.from + i));
  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-28 sm:px-4 lg:pb-8" style={{ overflowAnchor: 'none' }}>
      <button
        type="button"
        onClick={() => { oldHeight.current = scroller.current!.scrollHeight; onExtend({ ...range, from: range.from - 1 }); }}
        className="min-h-11 w-full text-sm font-medium text-accent"
      >
        {t('지난달 보기')}
      </button>
      {months.map((m) => <Month key={dayKey(m)} month={dayKey(m)} days={days} today={today} selected={selected} onSelect={onSelect} />)}
      <div ref={sentinel} className="h-px" />
    </div>
  );
}

const WEEK = [...'일월화수목금토'];

const Month = memo(function Month({ month, days, today, selected, onSelect }: {
  month: string; days: Map<string, Day>; today: string; selected: string; onSelect: (day: string) => void;
}) {
  const { monthTitle, won } = useText();
  const first = parseISO(month);
  const dates = eachDayOfInterval({ start: first, end: endOfMonth(first) });
  return (
    <section className="mb-6" aria-label={monthTitle(first)}>
      <div className="sticky top-0 z-10 bg-bg px-2 pb-1 pt-2">
        <h2 className="text-xl font-bold">{monthTitle(first)}</h2>
        <div className="mt-1 grid grid-cols-7 text-center text-xs text-sub" aria-hidden>
          {WEEK.map((w) => <span key={w}>{w}</span>)}
        </div>
      </div>
      <div className="grid grid-cols-7 overflow-hidden rounded-2xl bg-card">
        {dates.map((d, i) => {
          const day = dayKey(d);
          const info = days.get(day);
          if (!info) return null;
          const past = day < today;
          const changed = info.income > 0 || info.expense > 0;
          const showBalance = info.balance !== null && (changed || day === today || d.getDate() === 1);
          const negative = info.balance !== null && info.balance < 0 && !past;
          const label = [
            dateLabel(day), info.income ? `수입 ${won(info.income)}` : '', info.expense ? `지출 ${won(info.expense)}` : '',
            info.balance !== null ? `잔고 ${won(info.balance)}` : '',
          ].filter(Boolean).join(', ');
          return (
            <button
              key={day} id={`day-${day}`} type="button" onClick={() => onSelect(day)} aria-label={label} aria-pressed={day === selected}
              style={i === 0 ? { gridColumnStart: d.getDay() + 1 } : undefined}
              className={`flex min-h-[74px] min-w-0 flex-col items-center border-t border-line pt-1.5 pb-1 text-center lg:min-h-28 lg:items-stretch lg:px-2 lg:text-left
                ${negative ? 'bg-neg-soft' : ''} ${day === selected ? 'ring-2 ring-inset ring-accent' : ''} ${past ? 'text-faint' : 'hover:bg-fill'}`}
            >
              <span className={`grid h-6 min-w-6 place-items-center self-center text-sm lg:self-start ${day === today ? 'rounded-full bg-ink font-bold text-card' : ''}`}>
                {d.getDate()}
              </span>
              <span className="w-full lg:hidden">
                {info.income > 0 && <span className={`block text-[11px] leading-[15px] tracking-tight ${past ? '' : 'text-accent'}`}>+{compact(info.income)}</span>}
                {info.expense > 0 && <span className={`block text-[11px] leading-[15px] tracking-tight ${past ? '' : 'text-sub'}`}>−{compact(info.expense)}</span>}
              </span>
              <span className="hidden w-full lg:block">
                {info.entries.slice(0, 3).map((e) => (
                  <span key={e.id} className={`flex justify-between gap-1 text-xs leading-[18px] ${e.isActive ? '' : 'line-through opacity-50'}`}>
                    <span className="truncate">{e.memo || (e.type === 'income' ? '수입' : '지출')}</span>
                    <span className={`shrink-0 ${e.type === 'income' && !past ? 'text-accent' : ''}`}>{e.type === 'income' ? '+' : '−'}{compact(e.amount)}</span>
                  </span>
                ))}
                {info.entries.length > 3 && <span className="text-xs text-sub">외 {info.entries.length - 3}건</span>}
              </span>
              {showBalance && (
                <span className={`mt-auto w-full whitespace-nowrap text-xs font-bold tracking-tight lg:text-right lg:text-[13px] ${negative ? 'text-neg' : ''}`}>
                  {compact(info.balance!)}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
});
