import { addDays, addMonths, differenceInCalendarDays, format, getDaysInMonth, parseISO } from 'date-fns';
import type { Anchor, Day, Entry, Ledger, RecurringException, RecurringTransaction, Transaction } from '../types';

export const dayKey = (d: Date) => format(d, 'yyyy-MM-dd');
export const shift = (day: string, n: number) => dayKey(addDays(parseISO(day), n));
export const newId = (prefix = 'tx') => `${prefix}-${crypto.randomUUID().slice(0, 13)}`;
const toDay = (s: string) => (s.length === 10 ? s : dayKey(parseISO(s)));
const signed = (e: { type: string; amount: number }) => (e.type === 'income' ? e.amount : -e.amount);

export const emptyLedger = (today: string): Ledger => ({
  anchor: { date: today, balance: 0, settled: [] },
  transactions: [],
  rules: [],
  exceptions: [],
});

export const isEmpty = (l: Ledger) =>
  !l.transactions.length && !l.rules.length && l.anchor.balance === 0;

export const normalizeTransactions = (list: Transaction[]): Transaction[] =>
  list.map((t) => ({ ...t, date: toDay(t.date) }));

// ---------- 반복 규칙 ----------

export function occursOn(rule: RecurringTransaction, day: string): boolean {
  if (day < rule.startDate || (rule.endDate && day > rule.endDate)) return false;
  const start = parseISO(rule.startDate);
  const target = parseISO(day);
  const diff = differenceInCalendarDays(target, start);
  switch (rule.frequency) {
    case 'daily':
      return true;
    case 'weekly':
      return diff % 7 === 0;
    case 'custom':
      return diff % Math.max(1, rule.customInterval || 1) === 0;
    case 'monthly':
      // 31일 규칙은 짧은 달에는 말일에 발생한다
      return target.getDate() === Math.min(start.getDate(), getDaysInMonth(target));
  }
}

/** from(포함) 이후 첫 발생일 */
export function nextOccurrence(rule: RecurringTransaction, from: string): string | null {
  let day = from > rule.startDate ? from : rule.startDate;
  const span = rule.frequency === 'custom' ? Math.max(31, rule.customInterval || 1) : 31;
  for (let i = 0; i <= span; i++, day = shift(day, 1)) if (occursOn(rule, day)) return day;
  return null;
}

// ---------- 달력 계산 ----------

const dynamicId = (ruleId: string, day: string) => `dynamic-${ruleId}-${day}`;

export function computeDays(l: Ledger, from: string, to: string): Map<string, Day> {
  const { anchor } = l;
  const settled = new Set(anchor.settled);
  const byDay = new Map<string, Transaction[]>();
  for (const t of l.transactions) byDay.set(t.date, [...(byDay.get(t.date) ?? []), t]);
  const exceptions = new Map(l.exceptions.map((e) => [`${e.recurringId}|${e.date}`, e]));

  const result = new Map<string, Day>();
  let balance = anchor.balance;
  for (let day = from < anchor.date ? from : anchor.date; day <= to; day = shift(day, 1)) {
    const manual = byDay.get(day) ?? [];
    const isSettled = (id: string) => day === anchor.date && settled.has(id);
    const entries: Entry[] = manual.map((t) => ({ ...t, dynamic: false, settled: isSettled(t.id) }));

    if (!anchor.clearedThrough || day > anchor.clearedThrough) {
      for (const r of l.rules) {
        if (!occursOn(r, day)) continue;
        const ex = exceptions.get(`${r.id}|${day}`);
        if (ex?.isDeleted || manual.some((t) => t.recurringId === r.id)) continue;
        const id = dynamicId(r.id, day);
        entries.push({
          id, date: day, type: r.type, amount: r.amount, memo: r.memo,
          isActive: ex?.isActive !== false, recurringId: r.id, isRecurring: true,
          dynamic: true, settled: isSettled(id),
        });
      }
    }

    const active = entries.filter((e) => e.isActive);
    const sum = (type: string) => active.reduce((s, e) => (e.type === type ? s + e.amount : s), 0);
    if (day >= anchor.date) balance += active.reduce((s, e) => (e.settled ? s : s + signed(e)), 0);
    if (day >= from) {
      result.set(day, {
        entries, income: sum('income'), expense: sum('expense'),
        balance: day < anchor.date ? null : balance,
      });
    }
  }
  return result;
}

export const balanceOn = (l: Ledger, day: string) => computeDays(l, day, day).get(day)?.balance ?? null;

export function lowest(days: Map<string, Day>, from: string, to: string) {
  let min: { date: string; balance: number } | null = null;
  for (const [date, d] of days) {
    if (date < from || date > to || d.balance === null) continue;
    if (!min || d.balance < min.balance) min = { date, balance: d.balance };
  }
  return min;
}

// ---------- 변경 ----------

const withSettled = (l: Ledger, oldId: string, id: string): Anchor =>
  l.anchor.settled.includes(oldId) ? { ...l.anchor, settled: [...l.anchor.settled, id] } : l.anchor;

const putException = (list: RecurringException[], e: RecurringException) => [
  ...list.filter((x) => !(x.recurringId === e.recurringId && x.date === e.date)),
  e,
];

export type EntryValues = Pick<Transaction, 'type' | 'amount' | 'memo' | 'date'>;

export const addTransaction = (l: Ledger, v: EntryValues): Ledger => ({
  ...l,
  transactions: [...l.transactions, { ...v, id: newId(), isActive: true }],
});

export const addRule = (l: Ledger, rule: Omit<RecurringTransaction, 'id'>): Ledger => ({
  ...l,
  rules: [...l.rules, { ...rule, id: newId('rec') }],
});

/** 이 내역 하나만 고친다. 반복 내역이면 그날 것만 따로 떼어낸다. */
export function editEntry(l: Ledger, entry: Entry, v: EntryValues): Ledger {
  if (!entry.dynamic) {
    return { ...l, transactions: l.transactions.map((t) => (t.id === entry.id ? { ...t, ...v } : t)) };
  }
  const id = newId();
  return {
    ...l,
    anchor: withSettled(l, entry.id, id),
    transactions: [
      ...l.transactions,
      { ...v, id, isActive: entry.isActive, recurringId: entry.recurringId, isRecurring: true },
    ],
    exceptions: putException(l.exceptions, { recurringId: entry.recurringId!, date: entry.date, isDeleted: true }),
  };
}

export function deleteEntry(l: Ledger, entry: Entry): Ledger {
  if (!entry.dynamic) return { ...l, transactions: l.transactions.filter((t) => t.id !== entry.id) };
  return {
    ...l,
    exceptions: putException(l.exceptions, { recurringId: entry.recurringId!, date: entry.date, isDeleted: true }),
  };
}

export function toggleEntry(l: Ledger, entry: Entry): Ledger {
  if (!entry.dynamic) {
    return { ...l, transactions: l.transactions.map((t) => (t.id === entry.id ? { ...t, isActive: !t.isActive } : t)) };
  }
  return {
    ...l,
    exceptions: putException(l.exceptions, { recurringId: entry.recurringId!, date: entry.date, isActive: !entry.isActive }),
  };
}

const hasOccurrenceBefore = (rule: RecurringTransaction, day: string) => {
  const first = nextOccurrence(rule, rule.startDate);
  return first !== null && first < day;
};

/** from부터의 반복을 끝낸다. 그 전 기록은 남긴다. */
export function endRule(l: Ledger, ruleId: string, from: string): Ledger {
  const rule = l.rules.find((r) => r.id === ruleId);
  if (!rule) return l;
  const keepPast = hasOccurrenceBefore(rule, from);
  return {
    ...l,
    rules: keepPast
      ? l.rules.map((r) => (r.id === ruleId ? { ...r, endDate: shift(from, -1) } : r))
      : l.rules.filter((r) => r.id !== ruleId),
    transactions: l.transactions.filter((t) => t.recurringId !== ruleId || t.date < from),
    exceptions: l.exceptions.filter((e) => e.recurringId !== ruleId || (keepPast && e.date < from)),
  };
}

export type RuleValues = Omit<RecurringTransaction, 'id'>;

/**
 * from부터 새 값으로 바꾼다. 지난 내역의 금액은 바뀌지 않도록 규칙을 둘로 나눈다.
 * values.startDate가 from과 다르거나 주기가 바뀌면 일정이 바뀐 것으로 보고,
 * 따로 고쳐 둔 이후 내역은 정리한다(두 번 계산되는 것을 막기 위해).
 */
export function changeRule(l: Ledger, ruleId: string, from: string, values: RuleValues, replacedTxId?: string): Ledger {
  const rule = l.rules.find((r) => r.id === ruleId);
  if (!rule) return l;
  const rescheduled =
    values.startDate !== from || values.frequency !== rule.frequency ||
    (values.frequency === 'custom' && values.customInterval !== rule.customInterval);
  const split = hasOccurrenceBefore(rule, from);
  const id = split ? newId('rec') : ruleId;

  let startDate = values.startDate;
  let extra: RecurringException[] = [];
  if (!rescheduled) {
    startDate = split ? from : rule.startDate;
    const wanted = parseISO(rule.startDate).getDate();
    if (split && rule.frequency === 'monthly' && parseISO(from).getDate() !== wanted) {
      // 31일 규칙을 2월 28일부터 바꿔도 3월은 31일이어야 한다. 직전의 31일을 시작일로 쓰고 그날은 숨긴다.
      let m = addMonths(parseISO(`${from.slice(0, 7)}-01`), -1);
      while (getDaysInMonth(m) < wanted) m = addMonths(m, -1);
      startDate = `${format(m, 'yyyy-MM')}-${String(wanted).padStart(2, '0')}`;
      const probe: RecurringTransaction = { ...rule, startDate, endDate: undefined };
      for (let d: string | null = startDate; d && d < from; d = nextOccurrence(probe, shift(d, 1))) {
        extra.push({ recurringId: id, date: d, isDeleted: true });
      }
    }
  }

  const next: RecurringTransaction = { ...values, id, startDate };
  const mine = (x: { recurringId?: string; date: string }) => x.recurringId === ruleId && x.date >= from;
  return {
    ...l,
    anchor: split ? withSettled(l, dynamicId(ruleId, from), dynamicId(id, from)) : l.anchor,
    rules: split
      ? [...l.rules.map((r) => (r.id === ruleId ? { ...r, endDate: shift(from, -1) } : r)), next]
      : l.rules.map((r) => (r.id === ruleId ? next : r)),
    transactions: l.transactions
      .filter((t) => t.id !== replacedTxId && !(rescheduled && mine(t)))
      .map((t) => (mine(t) ? { ...t, recurringId: id } : t)),
    exceptions: [
      ...l.exceptions
        .filter((e) => !(mine(e) && (rescheduled || (replacedTxId && e.date === from))))
        .map((e) => (mine(e) ? { ...e, recurringId: id } : e)),
      ...extra,
    ],
  };
}

/** 오늘 실제 잔고로 맞춘다. clear면 오늘까지의 내역을 지우고 내일부터의 내역과 반복 규칙은 그대로 둔다. */
export function setBalance(l: Ledger, today: string, balance: number, settled: string[], clear: boolean): Ledger {
  const anchor: Anchor = { date: today, balance, settled, clearedThrough: l.anchor.clearedThrough };
  if (!clear) return { ...l, anchor };
  return {
    anchor: { date: today, balance, settled: [], clearedThrough: today },
    transactions: l.transactions.filter((t) => t.date > today),
    rules: l.rules.filter((r) => !r.endDate || r.endDate > today),
    exceptions: l.exceptions.filter((e) => e.date > today),
  };
}

// ---------- 예전 버전과의 호환 ----------

/** 예전 앱이 오늘까지 더하던 금액. 예전 앱은 "기초 자산"에 이 값을 더해 오늘 잔고를 보여줬다. */
export function legacyNet(l: Omit<Ledger, 'anchor'>, today: string): number {
  const monthStart = `${today.slice(0, 7)}-01`;
  let net = l.transactions.reduce((s, t) => (t.isActive && t.date <= today ? s + signed(t) : s), 0);
  for (let day = monthStart; day <= today; day = shift(day, 1)) {
    for (const r of l.rules) {
      if (!occursOn(r, day)) continue;
      const ex = l.exceptions.find((e) => e.recurringId === r.id && e.date === day);
      if (ex?.isDeleted || ex?.isActive === false) continue;
      if (l.transactions.some((t) => t.recurringId === r.id && t.date === day)) continue;
      net += signed(r);
    }
  }
  return net;
}

/** 예전 데이터(기초 자산)를 화면에 보이던 오늘 잔고 그대로 새 형식으로 옮긴다. */
export function fromLegacy(initialBalance: number, rest: Omit<Ledger, 'anchor'>, today: string): Ledger {
  const body = { ...rest, transactions: normalizeTransactions(rest.transactions) };
  const draft: Ledger = { ...body, anchor: { date: today, balance: initialBalance + legacyNet(body, today), settled: [] } };
  const todays = computeDays(draft, today, today).get(today)!.entries;
  return { ...draft, anchor: { ...draft.anchor, settled: todays.map((e) => e.id) } };
}

// ---------- 기기 간 병합 ----------

const pack = {
  tx: (t: Transaction) => JSON.stringify([t.date, t.type, t.amount, t.memo, t.isActive, t.recurringId ?? '', !!t.isRecurring]),
  rule: (r: RecurringTransaction) =>
    JSON.stringify([r.type, r.amount, r.memo, r.startDate, r.endDate ?? '', r.frequency, r.customInterval ?? 0]),
  ex: (e: RecurringException) => JSON.stringify([e.isActive !== false, !!e.isDeleted]),
  anchor: (a: Anchor) => JSON.stringify([a.date, a.balance, [...a.settled].sort(), a.clearedThrough ?? '']),
};
const exKey = (e: RecurringException) => `${e.recurringId}|${e.date}`;
const idOf = <T extends { id: string }>(x: T) => x.id;

function mergeList<T>(base: T[], mine: T[], theirs: T[], key: (x: T) => string, eq: (x: T) => string): T[] {
  const index = (list: T[]) => new Map(list.map((x) => [key(x), x]));
  const [b, m, t] = [index(base), index(mine), index(theirs)];
  const out: T[] = [];
  for (const k of new Set([...t.keys(), ...m.keys()])) {
    const [bv, mv, tv] = [b.get(k), m.get(k), t.get(k)];
    const iChanged = (bv && eq(bv)) !== (mv && eq(mv));
    const pick = iChanged ? mv : tv;
    if (pick) out.push(pick);
  }
  return out;
}

/** 공통 조상(base) 이후 양쪽이 바꾼 것을 합친다. 같은 항목을 둘 다 바꿨으면 mine이 이긴다. */
export function merge(base: Ledger, mine: Ledger, theirs: Ledger): Ledger {
  return {
    anchor: pack.anchor(base.anchor) !== pack.anchor(mine.anchor) ? mine.anchor : theirs.anchor,
    transactions: mergeList(base.transactions, mine.transactions, theirs.transactions, idOf<Transaction>, pack.tx),
    rules: mergeList(base.rules, mine.rules, theirs.rules, idOf<RecurringTransaction>, pack.rule),
    exceptions: mergeList(base.exceptions, mine.exceptions, theirs.exceptions, exKey, pack.ex),
  };
}

export function same(a: Ledger, b: Ledger): boolean {
  const canon = (l: Ledger) =>
    JSON.stringify([
      pack.anchor(l.anchor),
      l.transactions.map((t) => t.id + pack.tx(t)).sort(),
      l.rules.map((r) => r.id + pack.rule(r)).sort(),
      l.exceptions.map((e) => exKey(e) + pack.ex(e)).sort(),
    ]);
  return canon(a) === canon(b);
}
