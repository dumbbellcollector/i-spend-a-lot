import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addMonths, addWeeks, endOfWeek, parseISO, startOfWeek } from 'date-fns';
import { CalendarDays, Plus, Repeat, Settings } from 'lucide-react';
import type { Entry, Ledger } from './types';
import * as L from './lib/ledger';
import { addBackup, loadLedger, saveLedger, wipeLocal } from './lib/storage';
import { ComradeContext, dateLabel, shortDate, useText } from './lib/text';
import { useCloud } from './lib/useCloud';
import { BalanceSheet } from './components/BalanceSheet';
import { Calendar, type CalendarHandle } from './components/Calendar';
import { DayView } from './components/DayView';
import { EntrySheet, type Editing } from './components/EntrySheet';
import { RecurringPage } from './components/RecurringPage';
import { SettingsPage, type Theme } from './components/SettingsPage';
import { Button, Sheet } from './components/ui';

type Tab = 'calendar' | 'recurring' | 'settings';
const TABS = [
  { id: 'calendar', label: '달력', Icon: CalendarDays },
  { id: 'recurring', label: '반복', Icon: Repeat },
  { id: 'settings', label: '설정', Icon: Settings },
] as const;

function useLedgerStore(today: string) {
  const [ledger, setState] = useState(() => loadLedger(today));
  const ref = useRef(ledger);
  const get = useCallback(() => ref.current, []);
  const set = useCallback((l: Ledger) => {
    ref.current = l;
    saveLedger(l);
    setState(l);
  }, []);
  return { ledger, get, set };
}

function useToday() {
  const [today, setToday] = useState(() => L.dayKey(new Date()));
  useEffect(() => {
    const update = () => setToday(L.dayKey(new Date()));
    const timer = setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, []);
  return today;
}

function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('cashFlow_themeMode') as Theme) || 'system');
  useEffect(() => {
    localStorage.setItem('cashFlow_themeMode', theme);
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'system' && media.matches));
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);
  return [theme, setTheme] as const;
}

/** 키보드가 올라와도 시트가 가려지지 않도록 실제 보이는 영역을 CSS에 알려준다 */
function useVisualViewport() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      // 손가락으로 확대한 동안에는 레이아웃을 건드리지 않는다
      if (vv.scale > 1.01) return;
      document.documentElement.style.setProperty('--vvh', `${vv.height}px`);
      document.documentElement.style.setProperty('--vvt', `${vv.offsetTop}px`);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => { vv.removeEventListener('resize', update); vv.removeEventListener('scroll', update); };
  }, []);
}

function useIsWide() {
  const query = '(min-width: 1024px)';
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setWide(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return wide;
}

export default function App() {
  const [comrade, setComrade] = useState(false);
  return (
    <ComradeContext.Provider value={comrade}>
      <Main onEasterEgg={() => setComrade((c) => !c)} />
    </ComradeContext.Provider>
  );
}

function Main({ onEasterEgg }: { onEasterEgg: () => void }) {
  const { t, won, comrade } = useText();
  const today = useToday();
  const wide = useIsWide();
  const [theme, setTheme] = useTheme();
  useVisualViewport();
  const store = useLedgerStore(today);
  const { ledger } = store;
  const cloud = useCloud(store);

  const [showBalance, setShowBalance] = useState(() => localStorage.getItem('bc_show_balance') === '1');
  const toggleBalance = () => {
    localStorage.setItem('bc_show_balance', showBalance ? '0' : '1');
    setShowBalance(!showBalance);
  };

  const [tab, setTab] = useState<Tab>('calendar');
  const [selected, setSelected] = useState(today);
  const [dayOpen, setDayOpen] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [balanceOpen, setBalanceOpen] = useState<null | 'set' | 'tidy'>(null);
  const [toast, setToast] = useState<{ message: string; before: Ledger; after: Ledger } | null>(null);
  const [range, setRange] = useState({ from: 0, to: 26 });
  const calendar = useRef<CalendarHandle>(null);

  const days = useMemo(() => {
    const week = startOfWeek(parseISO(today));
    return L.computeDays(ledger, L.dayKey(addWeeks(week, range.from)), L.dayKey(endOfWeek(addWeeks(week, range.to))));
  }, [ledger, range, today]);
  const selectedDay = useMemo(() => days.get(selected) ?? L.computeDays(ledger, selected, selected).get(selected)!, [days, ledger, selected]);
  const todayInfo = days.get(today)!;
  const todayBalance = todayInfo.balance ?? 0;
  const low = useMemo(() => L.lowest(days, today, L.dayKey(addMonths(parseISO(today), 3))), [days, today]);

  const commit = (next: Ledger, message: string) => {
    setToast({ message, before: store.get(), after: next });
    store.set(next);
  };
  const replace = (next: Ledger, reason: string, message: string) => {
    addBackup(store.get(), reason);
    commit(next, message);
  };
  // 되돌리는 사이 다른 기기에서 들어온 변경은 살린다
  const undo = () => {
    if (!toast) return;
    store.set(L.merge(toast.after, toast.before, store.get()));
    setToast(null);
  };
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(timer);
  }, [toast]);

  const signOut = async () => {
    const saved = await cloud.sync();
    const question = saved
      ? '로그아웃하면 이 기기에서는 내역이 지워져요. 다시 로그인하면 돌아와요. 로그아웃할까요?'
      : '아직 클라우드에 저장하지 못한 변경이 있어요. 지금 로그아웃하면 사라질 수 있어요. 그래도 로그아웃할까요?';
    if (!window.confirm(question)) return;
    const id = cloud.user?.id;
    await cloud.signOut();
    store.set(L.emptyLedger(today));
    wipeLocal(id);
    setToast(null);
  };

  const select = useCallback((day: string) => {
    setSelected(day);
    setDayOpen(true);
  }, []);
  const goTo = (day: string) => {
    setTab('calendar');
    setSelected(day);
    setTimeout(() => calendar.current?.goTo(day));
  };

  const taps = useRef<number[]>([]);
  const [rain, setRain] = useState(false);
  const tapTitle = () => {
    taps.current = [...taps.current.filter((x) => Date.now() - x < 2000), Date.now()];
    if (taps.current.length < 5) return;
    taps.current = [];
    onEasterEgg();
    setRain(true);
    setTimeout(() => setRain(false), 4000);
  };

  const dayView = (
    <DayView
      day={selectedDay}
      showBalance={showBalance}
      onEdit={(entry: Entry) => setEditing({ mode: 'entry', entry })}
      onToggle={(entry) => store.set(L.toggleEntry(store.get(), entry))}
      onAdd={() => setEditing({ mode: 'new', date: selected })}
    />
  );
  const toastView = toast && (
    <div role="status" className="pointer-events-auto flex min-h-12 items-center gap-2 rounded-2xl bg-ink pl-4 pr-1 text-[15px] text-card">
      <span className="max-w-52 truncate">{toast.message}</span>
      <button type="button" onClick={undo} className="min-h-11 px-3 font-semibold underline underline-offset-4">{t('되돌리기')}</button>
    </div>
  );
  const daySheet = !wide && tab === 'calendar' && dayOpen;

  return (
    <div className="flex h-dvh flex-col pt-[env(safe-area-inset-top)] lg:flex-row">
      <nav aria-label="주 메뉴" className="order-last grid grid-cols-3 border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:order-first lg:flex lg:w-24 lg:flex-col lg:gap-2 lg:border-r lg:border-t-0 lg:pt-4">
        {TABS.map(({ id, label, Icon }) => (
          <button key={id} type="button" onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined}
            className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs lg:min-h-16 ${tab === id ? 'font-semibold text-accent' : 'text-sub'}`}>
            <Icon className="size-6" aria-hidden />{t(label)}
          </button>
        ))}
      </nav>

      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {tab === 'calendar' ? (
          <>
            {showBalance && (
              <div className="flex items-center gap-2 bg-card px-3 pt-2 text-[15px] lg:px-4">
                <p className="min-w-0 flex-1">
                  {t('오늘 잔고')} <b className={todayBalance < 0 ? 'text-neg' : ''}>{won(todayBalance)}</b>
                  {low && low.date !== today && (
                    <button type="button" onClick={() => goTo(low.date)} className={`block min-h-8 text-[13px] ${low.balance < 0 ? 'font-semibold text-neg' : 'text-sub'}`}>
                      {t('석 달 안 최저')} {won(low.balance)} · {shortDate(low.date)}
                    </button>
                  )}
                </p>
                <Button className="min-h-11 shrink-0 text-[15px]" onClick={() => setBalanceOpen('set')}>{t('잔고 맞추기')}</Button>
              </div>
            )}
            <Calendar ref={calendar} ledger={ledger} days={days} today={today} selected={selected} onSelect={select} range={range} onExtend={setRange}
              showBalance={showBalance} onTitleTap={tapTitle} onToday={() => goTo(today)} />
            <button type="button" aria-label="내역 추가" onClick={() => setEditing({ mode: 'new', date: selected < today ? today : selected })}
              className="absolute bottom-4 right-4 grid size-14 place-items-center rounded-2xl bg-accent text-on-accent shadow-lg lg:hidden">
              <Plus className="size-7" aria-hidden />
            </button>
          </>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <h1 className="mx-auto max-w-xl px-5 pt-5 text-2xl font-bold">{t(tab === 'recurring' ? '반복' : '설정')}</h1>
            {tab === 'recurring' ? (
              <RecurringPage ledger={ledger} today={today}
                onAdd={() => setEditing({ mode: 'new', date: today, repeat: true })}
                onEdit={(rule, from) => setEditing({ mode: 'rule', rule, from })} />
            ) : (
              <SettingsPage ledger={ledger} today={today} cloud={cloud} theme={theme} onTheme={setTheme} showBalance={showBalance} onToggleBalance={toggleBalance}
                onTidy={() => setBalanceOpen('tidy')} onSignOut={signOut} onReplace={replace} />
            )}
          </div>
        )}
        {!daySheet && toast && <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-start px-4 lg:justify-center">{toastView}</div>}
      </main>

      {wide && tab === 'calendar' && (
        <aside className="w-88 shrink-0 overflow-y-auto border-l border-line bg-card p-5" aria-label="선택한 날의 내역">
          <h2 className="mb-1 text-lg font-semibold">{dateLabel(selected)}</h2>
          {dayView}
        </aside>
      )}
      {daySheet && (
        <Sheet title={dateLabel(selected)} onClose={() => setDayOpen(false)} footer={toastView ? <div className="mx-auto">{toastView}</div> : undefined}>{dayView}</Sheet>
      )}

      {balanceOpen && (
        <BalanceSheet
          ledger={ledger} today={today} entries={todayInfo.entries} current={todayBalance} clear={balanceOpen === 'tidy'} showBalance={showBalance}
          onClose={() => setBalanceOpen(null)}
          onSave={(next) => {
            if (balanceOpen === 'tidy') replace(next, '지난 내역 정리 전', '지난 내역을 정리했어요');
            else commit(next, '잔고를 맞췄어요');
            setBalanceOpen(null);
          }}
        />
      )}
      {editing && (
        <EntrySheet editing={editing} ledger={ledger} showBalance={showBalance} onClose={() => setEditing(null)}
          onSave={(next, message) => { commit(next, message); setEditing(null); }} />
      )}
      {cloud.conflict && (
        <Sheet title="어느 데이터를 쓸까요?" onClose={cloud.dismissConflict}>
          <p className="mb-4 text-[15px] text-sub">클라우드와 이 기기에 서로 다른 내역이 있어요. 고르지 않은 쪽도 설정의 ‘이전 상태로 되돌리기’에 남아요.</p>
          <div className="space-y-2 pb-4">
            <Button tone="primary" className="w-full" onClick={() => cloud.resolveConflict('cloud')}>클라우드 데이터 쓰기</Button>
            <Button className="w-full" onClick={() => cloud.resolveConflict('local')}>이 기기 데이터 쓰기</Button>
          </div>
        </Sheet>
      )}
      {rain && (
        <div aria-hidden className="pointer-events-none fixed inset-0 z-50 overflow-hidden">
          {Array.from({ length: 40 }, (_, i) => (
            <span key={i} className="falling" style={{ left: `${(i * 37) % 100}%`, animationDuration: `${1.5 + (i % 7) * 0.25}s`, animationDelay: `${(i % 5) * 0.15}s` }}>
              {(comrade ? ['🛢️', '🇰🇵'] : ['💸', '💰', '💵', '🪙', '🇰🇷'])[i % (comrade ? 2 : 5)]}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
