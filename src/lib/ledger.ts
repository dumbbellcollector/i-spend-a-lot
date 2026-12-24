import { addDays, addMonths, differenceInCalendarDays, format, getDaysInMonth, parseISO } from 'date-fns';
import type { Anchor, BankItem, Card, CardBook, Day, Entry, Ledger, Notice, Purchase, RecurringException, RecurringTransaction, Transaction } from '../types';
import { billFor, billTotals, cardRuleId, nextPayDate } from './billing';

export const dayKey = (d: Date) => format(d, 'yyyy-MM-dd');
export const shift = (day: string, n: number) => dayKey(addDays(parseISO(day), n));
export const minuteNow = () => format(new Date(), "yyyy-MM-dd'T'HH:mm");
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
  !l.transactions.length && !l.rules.length && l.anchor.balance === 0 && !l.book?.cards.length && !l.book?.banks?.length;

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

/** now는 카드 이용 기간이 끝났는지 볼 때만 쓴다 */
export function computeDays(l: Ledger, from: string, to: string, now = dayKey(new Date())): Map<string, Day> {
  const { anchor } = l;
  const settled = new Set(anchor.settled);
  const byDay = new Map<string, Transaction[]>();
  for (const t of l.transactions) byDay.set(t.date, [...(byDay.get(t.date) ?? []), t]);
  const exceptions = new Map(l.exceptions.map((e) => [`${e.recurringId}|${e.date}`, e]));

  const cardOf = new Map(l.book?.cards.map((c) => [cardRuleId(c.id), c]));
  const cardRules = (l.book?.cards ?? []).flatMap((c): RecurringTransaction[] => (c.start
    ? [{ id: cardRuleId(c.id), type: 'expense', amount: c.expected ?? 0, memo: c.name, startDate: nextPayDate(c, c.start), frequency: 'monthly' }] : []));
  const totals = billTotals(l.book);

  const result = new Map<string, Day>();
  let balance = anchor.balance;
  for (let day = from < anchor.date ? from : anchor.date; day <= to; day = shift(day, 1)) {
    const manual = byDay.get(day) ?? [];
    const isSettled = (id: string) => day === anchor.date && settled.has(id);
    const tt = anchor.tidiedThrough;
    const isTidied = (id: string) => !!tt && (day < tt || (day === tt && isSettled(id)));
    const entries: Entry[] = manual.map((t) => ({ ...t, dynamic: false, settled: isSettled(t.id), tidied: isTidied(t.id) }));

    if (!anchor.clearedThrough || day > anchor.clearedThrough) {
      for (const r of [...l.rules, ...cardRules]) {
        if (!occursOn(r, day)) continue;
        const ex = exceptions.get(`${r.id}|${day}`);
        if (ex?.isDeleted || manual.some((t) => t.recurringId === r.id)) continue;
        const id = dynamicId(r.id, day);
        const card = cardOf.get(r.id);
        const bill = card ? billFor(card, day, r.amount, totals, now) : undefined;
        if (bill?.amount === 0) continue;
        entries.push({
          id, date: day, type: r.type, amount: bill?.amount ?? r.amount, memo: r.memo,
          ...(bill && { card: { spent: bill.spent, estimated: bill.estimated } }),
          isActive: ex?.isActive !== false, recurringId: r.id, isRecurring: true,
          dynamic: true, settled: isSettled(id), tidied: isTidied(id),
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

export const balanceOn = (l: Ledger, day: string, now?: string) => computeDays(l, day, day, now).get(day)?.balance ?? null;

/** 아직 잔고에 반영되지 않은 다음 발생일 */
export function upcoming(l: Ledger, rule: RecurringTransaction, today: string): string | null {
  const settled = l.anchor.settled.includes(dynamicId(rule.id, today));
  return nextOccurrence(rule, settled || (l.anchor.clearedThrough ?? '') >= today ? shift(today, 1) : today);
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

/**
 * 오늘까지의 내역을 정리한다. 지우지 않고 기록으로 남기되, 잔고는 오늘 금액에서 새로 계산하므로 더는 영향을 주지 않는다.
 * settled에 없는 오늘 내역은 아직 오가지 않은 돈으로 보고 계속 계산한다.
 */
export const tidy = (l: Ledger, today: string, balance: number, settled: string[]): Ledger => ({
  ...l,
  anchor: { date: today, balance, settled, at: minuteNow(), clearedThrough: l.anchor.clearedThrough, tidiedThrough: today },
});

/** 지금 잔고만 바꾼다. 지난 내역은 정리하지 않으므로 흐려지지 않는다. settled의 뜻은 tidy와 같다. */
export const setBalance = (l: Ledger, today: string, balance: number, settled: string[]): Ledger => ({
  ...l,
  anchor: { ...l.anchor, date: today, balance, settled, at: minuteNow() },
});

// ---------- 카드 ----------

/** 반복 내역이던 카드값을 카드가 넘겨받는다. start 전의 기록은 반복 내역에 그대로 남는다. */
export function absorbRules(l: Ledger, cardId: string, ruleIds: string[], start: string): Ledger {
  const to = cardRuleId(cardId);
  const mine = (x: { recurringId?: string; date: string }) => !!x.recurringId && ruleIds.includes(x.recurringId) && x.date >= start;
  const last = shift(start, -1);
  return {
    ...l,
    anchor: {
      ...l.anchor,
      settled: l.anchor.settled.map((s) => { const r = ruleIds.find((id) => s.startsWith(`dynamic-${id}-`)); return r ? s.replace(`dynamic-${r}-`, `dynamic-${to}-`) : s; }),
    },
    rules: l.rules.flatMap((r) => (!ruleIds.includes(r.id) ? [r] : !hasOccurrenceBefore(r, start) ? [] : [{ ...r, endDate: r.endDate && r.endDate < last ? r.endDate : last }])),
    transactions: l.transactions.map((t) => (mine(t) ? { ...t, recurringId: to } : t)),
    exceptions: l.exceptions.map((e) => (mine(e) ? { ...e, recurringId: to } : e)),
  };
}

/** 예전 방식(반복 내역에 이어진 카드)을 새 방식으로 바꾼다. 어느 기기에서 바꿔도 결과가 같다. */
export function adoptCards(l: Ledger): Ledger {
  let next = l;
  for (const c of l.book?.cards ?? []) {
    if (c.start) continue;
    const start = l.anchor.date;
    const linked = l.rules.filter((r) => c.ruleIds.includes(r.id)).sort((a, b) => a.startDate.localeCompare(b.startDate));
    next = absorbRules(next, c.id, c.ruleIds, start);
    const card: Card = { ...c, ruleIds: [], start, expected: linked[linked.length - 1]?.amount ?? 0 };
    next = { ...next, book: { ...next.book!, cards: next.book!.cards.map((x) => (x.id === c.id ? card : x)) } };
  }
  return next;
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
  anchor: (a: Anchor) => JSON.stringify([a.date, a.balance, [...a.settled].sort(), a.clearedThrough ?? '', a.tidiedThrough ?? '', a.at ?? '']),
  card: (c: Card) => JSON.stringify([c.name, c.payDay, c.closeDay, c.ruleIds, c.since, c.expected ?? '', c.start ?? '']),
  buy: (p: Purchase) => JSON.stringify([p.cardId, p.at, p.merchant, p.amount, p.months, p.foreign ?? '', p.canceled ?? '']),
  notice: (n: Notice) => n.text,
  bank: (i: BankItem) => JSON.stringify([i.pair ?? '', i.ask ?? '']),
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

const NO_BOOK: CardBook = { cards: [], purchases: [], notices: [] };
function mergeBook(base = NO_BOOK, mine = NO_BOOK, theirs = NO_BOOK): CardBook | undefined {
  const book: CardBook = {
    key: base.key !== mine.key ? mine.key : theirs.key,
    cards: mergeList(base.cards, mine.cards, theirs.cards, idOf<Card>, pack.card),
    purchases: mergeList(base.purchases, mine.purchases, theirs.purchases, idOf<Purchase>, pack.buy),
    notices: mergeList(base.notices, mine.notices, theirs.notices, idOf<Notice>, pack.notice),
    banks: mergeList(base.banks ?? [], mine.banks ?? [], theirs.banks ?? [], idOf<{ id: string }>, idOf),
    bankLog: mergeList(base.bankLog ?? [], mine.bankLog ?? [], theirs.bankLog ?? [], idOf<BankItem>, pack.bank),
  };
  return book.key || book.cards.length || book.purchases.length || book.notices.length || book.banks!.length ? book : undefined;
}

/** 공통 조상(base) 이후 양쪽이 바꾼 것을 합친다. 같은 항목을 둘 다 바꿨으면 mine이 이긴다. */
export function merge(base: Ledger, mine: Ledger, theirs: Ledger): Ledger {
  return {
    anchor: pack.anchor(base.anchor) !== pack.anchor(mine.anchor) ? mine.anchor : theirs.anchor,
    transactions: mergeList(base.transactions, mine.transactions, theirs.transactions, idOf<Transaction>, pack.tx),
    rules: mergeList(base.rules, mine.rules, theirs.rules, idOf<RecurringTransaction>, pack.rule),
    exceptions: mergeList(base.exceptions, mine.exceptions, theirs.exceptions, exKey, pack.ex),
    book: mergeBook(base.book, mine.book, theirs.book),
  };
}

export function same(a: Ledger, b: Ledger): boolean {
  const canon = (l: Ledger) =>
    JSON.stringify([
      pack.anchor(l.anchor),
      l.transactions.map((t) => t.id + pack.tx(t)).sort(),
      l.rules.map((r) => r.id + pack.rule(r)).sort(),
      l.exceptions.map((e) => exKey(e) + pack.ex(e)).sort(),
      l.book?.key ?? '',
      (l.book?.cards ?? []).map((c) => c.id + pack.card(c)).sort(),
      (l.book?.purchases ?? []).map((p) => p.id + pack.buy(p)).sort(),
      (l.book?.notices ?? []).map((n) => n.id).sort(),
      (l.book?.banks ?? []).map((b) => b.id).sort(),
      (l.book?.bankLog ?? []).map((i) => i.id + pack.bank(i)).sort(),
    ]);
  return canon(a) === canon(b);
}
