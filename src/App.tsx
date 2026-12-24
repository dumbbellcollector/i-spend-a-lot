import { type CSSProperties, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addMonths, endOfMonth, format, parseISO, startOfMonth, startOfWeek } from 'date-fns';
import { ko } from 'date-fns/locale';
import { CalendarDays, CreditCard, Plus, Repeat, Settings } from 'lucide-react';
import type { Entry, Ledger } from './types';
import { bankNotices, bankOf, connectBank, disconnectBank, questions } from './lib/bank';
import { setKey } from './lib/cards';
import * as L from './lib/ledger';
import { addBackup, loadLedger, saveLedger, wipeLocal } from './lib/storage';
import { Presence, Screens, SPRINGS, reducedMotion, usePresence } from './lib/motion';
import { ComradeContext, dateLabel, useText } from './lib/text';
import { useCloud } from './lib/useCloud';
import { Calendar, type CalendarHandle } from './components/Calendar';
import { BankCheckSheet } from './components/BankCheckSheet';
import { CardPage } from './components/CardPage';
import { CardSheet, GuideSheet, PurchaseSheet, SpentSheet, type CardPanel } from './components/CardSheets';
import { DayView } from './components/DayView';
import { EntrySheet, type Editing } from './components/EntrySheet';
import { RecurringPage } from './components/RecurringPage';
import { SettingsPage, type Theme } from './components/SettingsPage';
import { TidySheet } from './components/TidySheet';
import { Lens } from './glass/Lens';
import { Button, Sheet } from './components/ui';

type Tab = 'calendar' | 'cards' | 'recurring' | 'settings';
const TABS = [
  { id: 'calendar', label: '달력', Icon: CalendarDays },
  { id: 'cards', label: '카드', Icon: CreditCard },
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

function Toast({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const { closing, done } = usePresence();
  useLayoutEffect(() => {
    if (reducedMotion()) return closing ? done() : undefined;
    const hidden = { opacity: 0, transform: 'translateY(24px) scale(0.85)' };
    const shown = { opacity: 1, transform: 'none' };
    if (!closing) return void ref.current!.animate([hidden, shown], SPRINGS.snappy);
    ref.current!.animate([shown, hidden], { duration: 220, easing: 'ease-in', fill: 'forwards' }).onfinish = done;
  }, [closing, done]);
  return <div ref={ref} inert={closing}>{children}</div>;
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
  const { t, comrade } = useText();
  const today = useToday();
  const wide = useIsWide();
  const [theme, setTheme] = useTheme();
  useVisualViewport();
  const store = useLedgerStore(today);
  const { ledger } = store;
  const cloud = useCloud(store);

  const [showBalance, setShowBalance] = useState(() => localStorage.getItem('bc_show_balance') !== '0');
  const toggleBalance = () => {
    localStorage.setItem('bc_show_balance', showBalance ? '0' : '1');
    setShowBalance(!showBalance);
  };

  const [tab, setTab] = useState<Tab>('calendar');
  const [selected, setSelected] = useState(today);
  const [dayOpen, setDayOpen] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [panel, setPanel] = useState<CardPanel | null>(null);
  const [tidyOpen, setTidyOpen] = useState<'tidy' | 'balance' | null>(null);
  const [toast, setToast] = useState<{ message: string; before: Ledger; after: Ledger } | null>(null);
  const [range, setRange] = useState({ from: 0, to: 5 });
  // 떠나는 달력과 새 달력이 잠깐 함께 있을 수 있어, 나중에 붙은 것을 쓴다
  const calendar = useRef<CalendarHandle | null>(null);
  const calendarRef = useCallback((c: CalendarHandle | null) => { if (c) calendar.current = c; }, []);
  const tabIndex = TABS.findIndex((x) => x.id === tab);
  const pill = useRef<HTMLSpanElement>(null);
  const lastTab = useRef(tabIndex);
  useEffect(() => {
    if (lastTab.current === tabIndex) return;
    lastTab.current = tabIndex;
    // 폰에서는 유리 방울이 옮겨 가는 동안 살짝 늘어났다가 돌아온다
    if (!wide && !reducedMotion()) pill.current!.animate([{ scale: 1 }, { scale: '1.25 1.08', offset: 0.35 }, { scale: 1 }], { duration: 420, easing: 'ease-in-out' });
  }, [tabIndex, wide]);

  const days = useMemo(() => {
    const now = parseISO(today);
    const from = range.from < 0 ? startOfMonth(addMonths(now, range.from)) : startOfWeek(now);
    return L.computeDays(ledger, L.dayKey(from), L.dayKey(endOfMonth(addMonths(now, range.to))));
  }, [ledger, range, today]);
  const selectedDay = useMemo(() => days.get(selected) ?? L.computeDays(ledger, selected, selected).get(selected)!, [days, ledger, selected]);
  const todayInfo = days.get(today)!;

  const commit = (next: Ledger, message: string) => {
    setToast({ message, before: store.get(), after: next });
    store.set(next);
  };
  const replace = (next: Ledger, reason: string, message: string) => {
    addBackup(store.get(), reason);
    // 예전 상태로 돌아가도 단축어에 넣어 둔 주소는 계속 쓸 수 있어야 한다
    const key = store.get().book?.key;
    const adopted = L.adoptCards(next);
    commit(key && !L.isEmpty(adopted) ? setKey(adopted, key) : adopted, message);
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

  const clearDevice = (userId?: string) => {
    store.set(L.emptyLedger(today));
    wipeLocal(userId);
    setToast(null);
  };
  const signOut = async () => {
    const saved = await cloud.sync();
    const question = saved
      ? '로그아웃하면 이 기기에서는 내역이 지워져요. 다시 로그인하면 돌아와요. 로그아웃할까요?'
      : '아직 클라우드에 저장하지 못한 변경이 있어요. 지금 로그아웃하면 사라질 수 있어요. 그래도 로그아웃할까요?';
    if (!window.confirm(question)) return;
    const id = cloud.user?.id;
    await cloud.signOut();
    clearDevice(id);
  };
  const deleteAccount = async () => {
    const id = cloud.user?.id;
    if (!(await cloud.deleteAccount())) return false;
    clearDevice(id);
    return true;
  };

  const changeKey = useCallback((key: string) => {
    store.set(setKey(store.get(), key));
  }, [store.get, store.set]);
  const guided = panel?.kind === 'guide' ? (bankOf(panel.cardId) ?? ledger.book?.cards.find((c) => c.id === panel.cardId)) : undefined;
  const openBank = (id: string) => {
    store.set(connectBank(store.get(), id));
    setPanel({ kind: 'guide', cardId: id });
  };
  const [checking, setChecking] = useState(false);
  const toCheck = useMemo(() => ({ questions: questions(ledger), notices: bankNotices(ledger) }), [ledger]);
  const checkCount = toCheck.questions.length + toCheck.notices.length;
  const sources = useMemo(() => new Map(ledger.book?.bankLog?.map((i) => [i.id, `${bankOf(i.bankId)?.name ?? '은행'} · ${i.at.slice(11)}`])), [ledger]);

  const select = useCallback((day: string) => {
    setSelected(day);
    setDayOpen(true);
  }, []);
  // 지난 날짜는 열어 본 동안에만 보인다. 오늘을 누르거나, 다른 탭이나 앱으로 나가면 다시 닫힌다.
  const closePast = useCallback(() => {
    setRange((r) => (r.from < 0 ? { ...r, from: 0 } : r));
    setSelected((s) => (s < today ? today : s));
    setDayOpen(false);
  }, [today]);
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && range.from < 0 && closePast();
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [range.from, closePast]);
  // 다른 곳을 보고 있으면 오늘로 돌아가고, 이미 오늘이면 잔고 고치기를 연다
  const tapToday = () => {
    if (tab === 'calendar' && selected === today && calendar.current?.atToday()) setTidyOpen('balance');
    else goToday();
  };
  const goToday = () => {
    setDayOpen(false);
    setSelected(today);
    // 지난 날짜가 열려 있으면 달력이 오늘까지 미끄러져 온 뒤에 닫는다
    if (tab === 'calendar') calendar.current?.goToday();
    else setTab('calendar');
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
      sources={sources}
      onEdit={(entry: Entry) => setEditing({ mode: 'entry', entry })}
      onToggle={(entry) => store.set(L.toggleEntry(store.get(), entry))}
      onAdd={() => setEditing({ mode: 'new', date: selected })}
    />
  );
  const daySheet = !wide && tab === 'calendar' && dayOpen;
  const toastView = toast && (
    <div role="status" className="glass-thick pointer-events-auto relative isolate flex min-h-12 items-center gap-1 rounded-full pl-5 pr-2 text-[15px]">
      {!daySheet && <Lens kind="thick" />}
      <span className="max-w-52 truncate">{toast.message}</span>
      <button type="button" onClick={undo} className="min-h-11 px-3 font-semibold text-accent">{t('되돌리기')}</button>
    </div>
  );

  return (
    <div className="relative flex h-dvh flex-col lg:flex-row lg:gap-3 lg:p-3">
      {/* 폰의 아래쪽 막대. 크기와 배치는 애플 캘린더를 따른다: 오늘 · 메뉴 · 추가 */}
      <button type="button" aria-label={`오늘로 가기, ${dateLabel(today)}. 오늘에서 다시 누르면 잔고 고치기`} onClick={tapToday}
        className="glass press-glass bottom-bar isolate absolute left-6 z-20 flex size-12 flex-col items-center justify-center rounded-full lg:hidden">
        <Lens />
        <span className="text-[10px] font-medium leading-3">{format(parseISO(today), 'EEEEE', { locale: ko })}</span>
        <span className="text-[18px] font-medium leading-5">{Number(today.slice(8))}</span>
      </button>
      <button type="button" aria-label={tab !== 'cards' ? '내역 추가' : ledger.book?.cards.length ? '카드 내역 추가' : '카드 추가'}
        onClick={() => tab === 'cards' ? setPanel({ kind: ledger.book?.cards.length ? 'buy' : 'card' }) : setEditing({ mode: 'new', date: tab === 'calendar' && selected > today ? selected : today, repeat: tab === 'recurring' })}
        className="glass press-glass bottom-bar isolate absolute right-6 z-20 grid size-12 place-items-center rounded-full lg:hidden">
        <Lens />
        <Plus className="size-6" aria-hidden />
      </button>
      <nav aria-label="주 메뉴" className="glass bottom-bar isolate absolute inset-x-0 z-20 mx-auto grid w-[min(13.25rem,calc(100%-9.5rem))] grid-cols-4 rounded-full lg:p-1 lg:relative lg:inset-auto lg:mx-0 lg:flex lg:w-20 lg:shrink-0 lg:flex-col lg:gap-1 lg:rounded-[28px]">
        <Lens />
        <span ref={pill} data-pill aria-hidden style={{ '--i': tabIndex } as CSSProperties}
          className="tab-pill absolute inset-y-1 left-1 -z-10 w-[calc(100%/4-0.5rem)] rounded-full lg:inset-y-auto lg:left-1 lg:top-1 lg:h-18 lg:w-[calc(100%-0.5rem)] lg:rounded-3xl" />
        {TABS.map(({ id, label, Icon }) => (
          <button key={id} type="button" onClick={() => { if (id !== tab) closePast(); setTab(id); }} aria-label={t(label)} aria-current={tab === id ? 'page' : undefined}
            className={`press-glass flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-full transition-colors text-[11px] lg:min-h-18 lg:rounded-3xl ${tab === id ? 'font-bold text-accent' : 'font-semibold text-ink'}`}>
            <Icon className="size-[22px] lg:size-6" strokeWidth={tab === id ? 2.4 : 2} aria-hidden /><span className="hidden lg:inline">{t(label)}</span>
          </button>
        ))}
      </nav>

      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col lg:overflow-hidden lg:rounded-[28px]">
        <Screens index={tabIndex}>{tab === 'calendar' ? (
          <Calendar ref={calendarRef} ledger={ledger} days={days} today={today} selected={selected} onSelect={select} range={range} onExtend={setRange}
              showBalance={showBalance} onTitleTap={tapTitle} onToday={tapToday} onClosePast={closePast} />
        ) : (
          <div data-glass-source className="min-h-0 flex-1 overflow-y-auto">
            <h1 data-chunk className="mx-auto max-w-xl px-5 pt-[calc(1rem+env(safe-area-inset-top))] text-[32px] font-bold tracking-tight">{t(TABS[tabIndex].label)}</h1>
            {tab === 'cards' ? (
              <CardPage ledger={ledger} today={today} onOpen={setPanel} />
            ) : tab === 'recurring' ? (
              <RecurringPage ledger={ledger} today={today}
                onAdd={() => setEditing({ mode: 'new', date: today, repeat: true })}
                onEdit={(rule, from) => setEditing({ mode: 'rule', rule, from })} />
            ) : (
              <SettingsPage ledger={ledger} today={today} cloud={cloud} theme={theme} onTheme={setTheme} showBalance={showBalance} onToggleBalance={toggleBalance}
                onTidy={() => setTidyOpen('tidy')} onBank={openBank} onSignOut={signOut} onDeleteAccount={deleteAccount} onReplace={replace} />
            )}
          </div>
        )}</Screens>
        <div className="pointer-events-none absolute inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 flex justify-center px-4 lg:bottom-4">
          <Presence>{!daySheet && toast && <Toast>{toastView}</Toast>}</Presence>
          <Presence>{!toast && tab === 'calendar' && !dayOpen && checkCount > 0 && (
            <Toast>
              <button type="button" onClick={() => setChecking(true)} className="glass-thick press pointer-events-auto relative isolate flex min-h-12 items-center gap-2 rounded-full px-5 text-[15px]">
                <Lens kind="thick" />확인할 입출금 {checkCount}건<span className="font-semibold text-accent">보기</span>
              </button>
            </Toast>
          )}</Presence>
        </div>
      </main>

      {wide && tab === 'calendar' && (
        <aside className="w-88 shrink-0 overflow-y-auto rounded-[28px] bg-card p-6" aria-label="선택한 날의 내역">
          <h2 className="mb-1 text-xl font-bold tracking-tight">{dateLabel(selected)}</h2>
          <div key={selected} className="appear">{dayView}</div>
        </aside>
      )}
      <Presence>{daySheet && (
        <Sheet title={dateLabel(selected)} onClose={() => setDayOpen(false)} footer={toastView ? <div className="appear mx-auto">{toastView}</div> : undefined}>{dayView}</Sheet>
      )}</Presence>

      <Presence>{tidyOpen && (
        <TidySheet
          mode={tidyOpen} ledger={ledger} today={today} entries={todayInfo.entries} current={todayInfo.balance ?? 0} showBalance={showBalance}
          onClose={() => setTidyOpen(null)}
          onSave={(next) => {
            if (tidyOpen === 'tidy') replace(next, '지난 내역 정리 전', '지난 내역을 정리했어요');
            else replace(next, '잔고 고치기 전', '잔고를 고쳤어요');
            setTidyOpen(null);
          }}
        />
      )}</Presence>
      <Presence>{editing && (
        <EntrySheet editing={editing} ledger={ledger} showBalance={showBalance} onClose={() => setEditing(null)}
          onSave={(next, message) => { commit(next, message); setEditing(null); }} />
      )}</Presence>
      <Presence>{panel?.kind === 'card' && (
        <CardSheet card={panel.card} ledger={ledger} today={today} onClose={() => setPanel(null)} onGuide={(cardId) => setPanel({ kind: 'guide', cardId })}
          onSpent={(date) => setPanel({ kind: 'spent', card: panel.card!, date })}
          onSave={(next, message, cardId) => { commit(next, message); setPanel(cardId ? { kind: 'guide', cardId } : null); }} />
      )}</Presence>
      <Presence>{panel?.kind === 'buy' && (
        <PurchaseSheet purchase={panel.purchase} notice={panel.notice} ledger={ledger} today={today} onClose={() => setPanel(null)}
          onSave={(next, message) => { commit(next, message); setPanel(null); }} />
      )}</Presence>
      <Presence>{panel?.kind === 'spent' && (
        <SpentSheet card={panel.card} date={panel.date} ledger={ledger} today={today} onClose={() => setPanel(null)}
          onSave={(next, message) => { commit(next, message); setPanel(null); }} />
      )}</Presence>
      <Presence>{guided && (
        <GuideSheet target={guided} ledger={ledger} cloud={cloud} onKey={changeKey} onClose={() => setPanel(null)}
          {...(bankOf(guided.id) && {
            onBalance: () => { setPanel(null); setTidyOpen('balance'); },
            onDisconnect: () => { commit(disconnectBank(store.get(), guided.id), `${guided.name} 연결 끊음`); setPanel(null); },
          })} />
      )}</Presence>
      <Presence>{checking && (
        <BankCheckSheet {...toCheck} ledger={ledger} onClose={() => setChecking(false)} onSave={commit}
          onAdd={(date) => { setChecking(false); setEditing({ mode: 'new', date }); }} />
      )}</Presence>
      <Presence>{cloud.conflict && (
        <Sheet title="어느 데이터를 쓸까요?" onClose={cloud.dismissConflict}>
          <p className="mb-4 text-[15px] text-sub">클라우드와 이 기기에 서로 다른 내역이 있어요. 고르지 않은 쪽도 설정의 ‘이전 상태로 되돌리기’에 남아요.</p>
          <div className="space-y-2 pb-4">
            <Button tone="primary" className="w-full" onClick={() => cloud.resolveConflict('cloud')}>클라우드 데이터 쓰기</Button>
            <Button className="w-full" onClick={() => cloud.resolveConflict('local')}>이 기기 데이터 쓰기</Button>
          </div>
        </Sheet>
      )}</Presence>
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
