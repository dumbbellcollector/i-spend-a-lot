import { memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref, type SyntheticEvent } from 'react';
import { addMonths, endOfMonth, parseISO, startOfWeek } from 'date-fns';
import type { Day, Entry, Ledger, TransactionType } from '../types';
import { computeDays, dayKey, shift } from '../lib/ledger';
import { Lens } from '../glass/Lens';
import { scrollBehavior } from '../lib/motion';
import { compact, dateLabel, useText } from '../lib/text';

export interface CalendarHandle {
  goToday: () => void;
  /** 오늘이 맨 위에 있거나, 거기로 돌아가는 중인지 */
  atToday: () => boolean;
}
/** 이번 달을 0으로 본 표시 범위. from이 0이면 이번 달은 이번 주부터 보인다. */
export interface MonthRange {
  from: number;
  to: number;
}

interface Props {
  ledger: Ledger;
  days: Map<string, Day>;
  today: string;
  selected: string;
  onSelect: (day: string) => void;
  range: MonthRange;
  onExtend: (r: MonthRange) => void;
  showBalance: boolean;
  onTitleTap: () => void;
  onToday: () => void;
  onClosePast: () => void;
  ref?: Ref<CalendarHandle>;
}

const MAX_MONTHS_AHEAD = 36;
const MAX_MONTHS_BACK = 24;
const WEEK = [...'일월화수목금토'];

/** 아래로 이어지는 달력. 애플 캘린더처럼 매달 1일은 새 줄에서 시작하고, 달 이름은 1일이 있는 칸 위에 놓인다. */
export function Calendar({ ledger, days, today, selected, onSelect, range, onExtend, showBalance, onTitleTap, onToday, onClosePast, ref }: Props) {
  const { t, monthTitle, comrade } = useText();
  const header = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const monthsEl = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  /** 지난 달을 붙이거나 떼기 직전에 오늘 줄이 있던 높이 */
  const kept = useRef<number | null>(null);
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const months = Array.from({ length: range.to - range.from + 1 }, (_, i) => dayKey(addMonths(parseISO(`${thisMonth}-01`), range.from + i)).slice(0, 7));

  // 머리글 바로 아래에 걸친 달을 제목에 표시한다
  const updateMonth = () => {
    const top = scroller.current!.scrollTop + header.current!.offsetHeight + 8;
    const els = [...monthsEl.current!.children] as HTMLElement[];
    setMonth((els.filter((el) => el.offsetTop <= top).pop() ?? els[0]).dataset.month!);
  };
  useEffect(updateMonth, [today, range]);

  useEffect(() => {
    const io = new IntersectionObserver(
      ([e]) => e.isIntersecting && range.to < MAX_MONTHS_AHEAD && onExtend({ ...range, to: Math.min(MAX_MONTHS_AHEAD, range.to + 3) }),
      { root: scroller.current, rootMargin: '800px' },
    );
    io.observe(sentinel.current!);
    return () => io.disconnect();
  }, [range, onExtend]);

  const todayRow = () => monthsEl.current!.querySelector(`#day-${today}`)!.closest<HTMLElement>('[data-chunk]')!;
  const keepPlace = () => { kept.current = todayRow().getBoundingClientRect().top; };
  // 위에 지난 달을 붙이거나 떼도 보고 있던 자리가 밀리지 않게 한다
  const lastFrom = useRef(range.from);
  useLayoutEffect(() => {
    const el = scroller.current!;
    if (kept.current !== null) {
      el.scrollTop += todayRow().getBoundingClientRect().top - kept.current;
      // 바로 위의 지난 주들이 미끄러져 내려와서 열렸다는 것을 알 수 있게 한다
      if (range.from < lastFrom.current) el.scrollBy({ top: -200, behavior: scrollBehavior() });
    }
    kept.current = null;
    lastFrom.current = range.from;
  }, [range.from]);

  const returning = useRef(false);
  const pastOpen = range.from < 0;
  /** 지난 날짜를 닫으면 오늘 줄이 맨 위에 오게 되는 스크롤 위치 */
  const todayTop = () => (pastOpen ? todayRow().offsetTop - monthsEl.current!.offsetTop : 0);
  const arrive = () => {
    returning.current = false;
    if (!pastOpen) return;
    keepPlace();
    onClosePast();
  };
  useImperativeHandle(ref, () => ({
    goToday: () => {
      const el = scroller.current;
      if (!el) return;
      const top = todayTop();
      if (Math.abs(el.scrollTop - top) < 2) return arrive();
      returning.current = true;
      el.scrollTo({ top, behavior: scrollBehavior() });
    },
    atToday: () => returning.current || (!pastOpen && !!scroller.current && scroller.current.scrollTop < 24),
  }));
  const onScroll = () => {
    if (returning.current && Math.abs(scroller.current!.scrollTop - todayTop()) < 2) arrive();
    updateMonth();
  };
  const interrupt = (e: SyntheticEvent) => {
    if (!header.current!.contains(e.target as Node)) returning.current = false;
  };

  const monthDate = parseISO(`${month}-01`);
  return (
    <div ref={scroller} data-glass-source onScroll={onScroll} onPointerDown={interrupt} onWheel={interrupt} className="relative min-h-0 flex-1 overflow-y-auto bg-page overscroll-contain" style={{ overflowAnchor: 'none' }}>
        <header ref={header} data-chunk className="edge-fade sticky top-0 z-10 pt-[env(safe-area-inset-top)]">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 pt-2 lg:pt-4">
            <h1 onClick={onTitleTap} className="order-2 select-none whitespace-nowrap text-[25px] font-bold leading-tight tracking-tight">
              {comrade ? monthTitle(monthDate) : <><span className="font-semibold text-faint opacity-60">{monthDate.getFullYear()}년</span> <span key={month} className="appear inline-block">{monthDate.getMonth() + 1}월</span></>}
            </h1>
            <MonthTotal ledger={ledger} month={month} today={today} />
            <button type="button" onClick={onToday} className="glass press-glass relative isolate order-3 hidden min-h-11 justify-self-end lg:block rounded-full px-4 text-[15px] font-bold"><Lens />{t('오늘')}</button>
          </div>
          <div className="grid grid-cols-7 border-b border-line pb-1 pt-2 text-center text-xs font-medium" aria-hidden>
            {WEEK.map((w, i) => <span key={w} className={i % 6 ? 'text-ink' : 'text-faint'}>{w}</span>)}
          </div>
        </header>
        {range.from > -MAX_MONTHS_BACK && (
          <button
            type="button"
            onClick={() => { keepPlace(); onExtend({ ...range, from: range.from - 1 }); }}
            className="press mx-auto mb-1 block min-h-9 px-4 text-[13px] font-medium text-accent"
          >
            {t('지난 날짜 보기')}
          </button>
        )}
        <div ref={monthsEl}>
          {months.map((m, i) => {
            const first = `${m}-01`;
            const last = dayKey(endOfMonth(parseISO(first)));
            const from = range.from === 0 && i === 0 ? dayKey(startOfWeek(parseISO(today))) : dayKey(startOfWeek(parseISO(first)));
            const column = parseISO(first).getDay();
            const weeks: string[] = [];
            for (let w = from; w <= last; w = shift(w, 7)) weeks.push(w);
            return (
              <section key={m} data-month={m} aria-label={monthTitle(parseISO(first))}>
                {i > 0 && (
                  <div data-chunk className="relative flex h-13 items-end pb-1">
                    <h2 className={`absolute bottom-1 w-[calc(100%/7)] whitespace-nowrap text-center text-xl font-bold tracking-tight lg:pl-3 lg:text-left ${m === thisMonth ? 'text-accent' : ''}`} style={{ left: `${(column * 100) / 7}%` }}>
                      {Number(m.slice(5))}월
                    </h2>
                    {/* 합계는 달 이름의 반대쪽 빈자리에 */}
                    <div className={`flex w-full px-3 ${column > 3 ? 'justify-start' : 'justify-end'}`}><MonthTotal ledger={ledger} month={m} today={today} inline /></div>
                  </div>
                )}
                <div>
                  {weeks.map((w) => (
                    <Week key={w} start={w} month={m} days={days} today={today} onSelect={onSelect} showBalance={showBalance} showPast={range.from < 0}
                      selected={selected >= w && selected <= shift(w, 6) ? selected : null} />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
        <div ref={sentinel} className="h-28 lg:h-4" />
    </div>
  );
}

/** 이번 달은 앞으로 남은 금액만, 다른 달은 한 달 전체 */
function MonthTotal({ ledger, month, today, inline = false }: { ledger: Ledger; month: string; today: string; inline?: boolean }) {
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
    <p className={`whitespace-nowrap text-[13px] font-semibold leading-[17px] ${inline ? 'flex gap-2 pb-1' : ''}`}>
      <span className="block text-accent">{isThisMonth && <span className="font-normal text-sub">남은 </span>}+{compact(total.income)}</span>
      <span className="block text-neg">−{compact(total.expense)}</span>
    </p>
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

const Week = memo(function Week({ start, month, days, today, selected, onSelect, showBalance, showPast }: {
  start: string; month: string; days: Map<string, Day>; today: string; selected: string | null; onSelect: (day: string) => void; showBalance: boolean; showPast: boolean;
}) {
  const { t, won } = useText();
  return (
    <div data-chunk className="grid grid-cols-7">
      {Array.from({ length: 7 }, (_, i) => shift(start, i)).map((day) => {
        const info = days.get(day);
        if (!info || !day.startsWith(month)) return <span key={day} />;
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
          <div key={day} className="flex min-w-0 border-t border-line">
          <button
            id={`day-${day}`} type="button" onClick={() => onSelect(day)} aria-label={label} aria-pressed={day === selected}
            className={`press flex min-h-16 w-full min-w-0 flex-col items-center px-px pb-1.5 pt-1 text-center lg:min-h-21 lg:items-stretch lg:px-2 lg:pt-1 lg:text-left
              ${day === selected ? 'rounded-2xl bg-accent-soft' : negative ? 'bg-neg-soft' : ''} ${past ? 'text-faint' : ''}`}
          >
            <span className={`grid h-[22px] min-w-[22px] place-items-center self-center whitespace-nowrap text-[13px] lg:self-start ${day === today ? 'rounded-full bg-accent font-bold text-on-accent' : date.getDay() % 6 ? 'font-medium' : 'text-faint'}`}>
              {date.getDate()}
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
          </div>
        );
      })}
    </div>
  );
});
