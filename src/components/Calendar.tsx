import { memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { addWeeks, differenceInCalendarWeeks, endOfMonth, parseISO, startOfWeek } from 'date-fns';
import type { Day, Entry, Ledger, TransactionType } from '../types';
import { computeDays, dayKey, shift } from '../lib/ledger';
import { compact, dateLabel, useText } from '../lib/text';

export interface CalendarHandle {
  goTo(day: string): void;
}
/** 오늘이 있는 주를 0으로 본 표시 범위 */
export interface WeekRange {
  from: number;
  to: number;
}

interface Props {
  ledger: Ledger;
  days: Map<string, Day>;
  today: string;
  selected: string;
  onSelect: (day: string) => void;
  range: WeekRange;
  onExtend: (r: WeekRange) => void;
  showBalance: boolean;
  onTitleTap: () => void;
  onToday: () => void;
  ref?: Ref<CalendarHandle>;
}

const MAX_WEEKS_AHEAD = 156;
const WEEK = [...'일월화수목금토'];

/** 달 사이 여백 없이 주가 계속 이어지는 달력. 내역이 없는 주는 낮아져서 더 많은 날짜가 보인다. */
export function Calendar({ ledger, days, today, selected, onSelect, range, onExtend, showBalance, onTitleTap, onToday, ref }: Props) {
  const { t, monthTitle, comrade } = useText();
  const header = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const weeksEl = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const oldHeight = useRef<number | null>(null);
  const [target, setTarget] = useState<{ day: string } | null>(null);
  const [month, setMonth] = useState(today.slice(0, 7));
  const thisWeek = startOfWeek(parseISO(today));
  const weeks = Array.from({ length: range.to - range.from + 1 }, (_, i) => dayKey(addWeeks(thisWeek, range.from + i)));

  // 맨 위에 보이는 주가 속한 달을 제목에 표시한다
  const updateMonth = () => {
    const top = scroller.current!.scrollTop + header.current!.offsetHeight;
    const first = [...weeksEl.current!.children].find((el) => (el as HTMLElement).offsetTop + el.clientHeight / 2 > top) as HTMLElement | undefined;
    if (first?.dataset.month) setMonth(first.dataset.month);
  };
  useEffect(updateMonth, [today, range]);

  useEffect(() => {
    const io = new IntersectionObserver(
      ([e]) => e.isIntersecting && range.to < MAX_WEEKS_AHEAD && onExtend({ ...range, to: Math.min(MAX_WEEKS_AHEAD, range.to + 13) }),
      { root: scroller.current, rootMargin: '800px' },
    );
    io.observe(sentinel.current!);
    return () => io.disconnect();
  }, [range, onExtend]);

  // 위에 지난 주들을 붙여도 보고 있던 자리가 밀리지 않게 한다
  useLayoutEffect(() => {
    const el = scroller.current!;
    // 바로 위의 지난 주들이 조금 보이게 해서 열렸다는 것을 알 수 있게 한다
    if (oldHeight.current !== null) el.scrollTop += el.scrollHeight - oldHeight.current - 200;
    oldHeight.current = null;
  }, [range.from]);

  // 다른 탭에 다녀와도 이번 주부터 보인다
  useLayoutEffect(() => {
    if (range.from < 0) scroller.current!.scrollTop = (weeksEl.current!.children[-range.from] as HTMLElement).offsetTop - header.current!.offsetHeight;
  }, []);

  useEffect(() => {
    if (target) document.getElementById(`day-${target.day}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [target]);

  useImperativeHandle(ref, () => ({
    goTo(day) {
      if (day === today && range.from === 0) return scroller.current!.scrollTo({ top: 0, behavior: 'smooth' });
      const w = differenceInCalendarWeeks(parseISO(day), thisWeek);
      if (w < range.from || w > range.to) onExtend({ from: Math.min(w, range.from), to: Math.max(w, range.to) });
      setTarget({ day });
    },
  }));

  // 이번 달은 앞으로 남은 금액만, 다른 달은 한 달 전체
  const monthDate = parseISO(`${month}-01`);
  const isThisMonth = month === today.slice(0, 7);
  const total = useMemo(() => {
    const first = `${month}-01`;
    let [income, expense] = [0, 0];
    for (const d of computeDays(ledger, isThisMonth ? today : first, dayKey(endOfMonth(parseISO(first)))).values()) {
      for (const e of d.entries) {
        if (!e.isActive || (isThisMonth && e.settled)) continue;
        if (e.type === 'income') income += e.amount;
        else expense += e.amount;
      }
    }
    return { income, expense };
  }, [ledger, month, isThisMonth, today]);

  return (
    <div ref={scroller} onScroll={updateMonth} className="relative min-h-0 flex-1 scroll-pt-32 overflow-y-auto overscroll-contain" style={{ overflowAnchor: 'none' }}>
        <header ref={header} className="edge-fade sticky top-0 z-10 pt-[env(safe-area-inset-top)]">
          <div className="flex items-center gap-3 px-4 pt-2 lg:pt-4">
            <h1 onClick={onTitleTap} className="select-none whitespace-nowrap text-[30px] font-bold leading-tight tracking-tight">
              {comrade ? monthTitle(monthDate) : <>{monthDate.getMonth() + 1}월 <span className="text-base font-medium text-sub">{monthDate.getFullYear()}</span></>}
            </h1>
            <p className="min-w-0 flex-1 text-right text-[13px] leading-[17px]">
              <span className="block font-semibold text-accent">{isThisMonth && <span className="font-normal text-sub">남은 </span>}+{compact(total.income)}</span>
              <span className="block font-semibold text-neg">−{compact(total.expense)}</span>
            </p>
            <button type="button" onClick={onToday} className="glass press min-h-11 shrink-0 rounded-full px-4 text-[15px] font-semibold">{t('오늘')}</button>
          </div>
          <div className="grid grid-cols-7 pb-1 pt-2 text-center text-xs font-medium text-sub" aria-hidden>
            {WEEK.map((w) => <span key={w}>{w}</span>)}
          </div>
        </header>
        {range.from > -104 && (
          <button
            type="button"
            onClick={() => { oldHeight.current = scroller.current!.scrollHeight; onExtend({ ...range, from: range.from - 5 }); }}
            className="mx-auto mb-1 block min-h-9 px-4 text-[13px] font-medium text-accent"
          >
            {t('지난 날짜 보기')}
          </button>
        )}
        <div ref={weeksEl}>
          {weeks.map((w) => (
            <Week key={w} start={w} days={days} today={today} onSelect={onSelect} showBalance={showBalance} showPast={range.from < 0}
              selected={selected >= w && selected <= shift(w, 6) ? selected : null} />
          ))}
        </div>
        <div ref={sentinel} className="h-28 lg:h-4" />
    </div>
  );
}

/** 정리했거나 꺼 둔 내역. 흐린 기울임꼴에 괄호를 쳐서 보여준다. */
const isGhost = (e: Entry) => e.tidied || !e.isActive;
const amountStyle = (type: TransactionType, ghost: boolean) =>
  ghost ? 'italic text-faint opacity-70' : `font-semibold ${type === 'income' ? 'text-accent' : 'text-neg'}`;
const amountText = (type: TransactionType, amount: number, ghost: boolean) => {
  const text = `${type === 'income' ? '+' : '−'}${compact(amount)}`;
  return ghost ? `(${text})` : text;
};

const Week = memo(function Week({ start, days, today, selected, onSelect, showBalance, showPast }: {
  start: string; days: Map<string, Day>; today: string; selected: string | null; onSelect: (day: string) => void; showBalance: boolean; showPast: boolean;
}) {
  const { t, won } = useText();
  return (
    <div className="grid grid-cols-7" data-month={shift(start, 3).slice(0, 7)}>
      {Array.from({ length: 7 }, (_, i) => shift(start, i)).map((day) => {
        const info = days.get(day);
        if (!info) return <span key={day} />;
        const date = parseISO(day);
        const past = day < today;
        // 지난 날짜를 열지 않았으면 이번 주의 지난 날도 비워 둔다
        const entries = past && !showPast ? [] : [...info.entries].sort((a, b) => Number(isGhost(a)) - Number(isGhost(b)) || b.amount - a.amount);
        const lines = [false, true].flatMap((ghost) =>
          (['income', 'expense'] as const).map((type) => ({
            ghost, type, sum: entries.reduce((s, e) => (e.type === type && isGhost(e) === ghost ? s + e.amount : s), 0),
          })),
        ).filter((l) => l.sum > 0);
        const names = entries.map((e) => e.memo || t(e.type === 'income' ? '수입' : '지출'));
        const negative = showBalance && !past && info.balance !== null && info.balance < 0;
        const label = [
          dateLabel(day), ...lines.map((l) => `${l.ghost ? '계산에서 뺀 ' : ''}${l.type === 'income' ? '수입' : '지출'} ${won(l.sum)}`), names.join(' '),
          showBalance && info.balance !== null ? `잔고 ${won(info.balance)}` : '',
        ].filter(Boolean).join(', ');
        return (
          <button
            key={day} id={`day-${day}`} type="button" onClick={() => onSelect(day)} aria-label={label} aria-pressed={day === selected}
            className={`flex min-h-16 min-w-0 flex-col items-center border-t border-line px-px pb-1.5 pt-1 text-center transition-colors lg:min-h-21 lg:items-stretch lg:px-2 lg:pt-1 lg:text-left
              ${day === selected ? 'rounded-2xl bg-accent-soft' : negative ? 'bg-neg-soft' : date.getMonth() % 2 ? 'bg-card' : ''} ${past ? 'text-faint' : ''}`}
          >
            <span className={`grid h-[22px] min-w-[22px] place-items-center self-center whitespace-nowrap text-[13px] lg:self-start ${day === today ? 'rounded-full bg-accent font-bold text-on-accent' : date.getDate() === 1 ? 'font-bold' : ''}`}>
              {date.getDate() === 1 ? `${date.getMonth() + 1}월 1일` : date.getDate()}
            </span>
            <span className="w-full lg:hidden">
              {lines.map((l) => (
                <span key={`${l.type}${l.ghost}`} className={`block text-xs leading-[15px] tracking-tight ${amountStyle(l.type, l.ghost)}`}>{amountText(l.type, l.sum, l.ghost)}</span>
              ))}
              {/* 이름은 두 개까지 한 줄씩. "+"는 금액에만 쓴다. */}
              {entries.slice(0, 2).map((e, i) => (
                <span key={e.id} className={`block overflow-hidden whitespace-nowrap text-[10.5px] leading-[13px] tracking-tighter ${isGhost(e) ? 'italic text-faint opacity-70' : 'text-sub'}`}>{names[i]}</span>
              ))}
              {names.length > 2 && <span className="block text-[10.5px] leading-[13px] text-faint">외 {names.length - 2}건</span>}
            </span>
            <span className="hidden w-full lg:block">
              {entries.map((e) => (
                <span key={e.id} className="flex justify-between gap-1 text-[13px] leading-5">
                  <span className={`truncate ${isGhost(e) ? 'italic text-faint opacity-70' : ''}`}>{e.memo || t(e.type === 'income' ? '수입' : '지출')}</span>
                  <span className={`shrink-0 ${amountStyle(e.type, isGhost(e))}`}>{amountText(e.type, e.amount, isGhost(e))}</span>
                </span>
              ))}
            </span>
            {showBalance && info.balance !== null && (
              <span className={`mt-auto w-full whitespace-nowrap pt-0.5 text-[11px] tracking-tight lg:text-right ${negative ? 'text-neg' : 'text-sub'}`}>{compact(info.balance)}</span>
            )}
          </button>
        );
      })}
    </div>
  );
});
