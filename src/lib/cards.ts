import { format, parseISO } from 'date-fns';
import type { Card, CardBook, Ledger, Purchase } from '../types';
import { billFor, billTotals, cardRuleId, isFix, nextPayDate, payDateFor, periodOf } from './billing';
import { absorbRules, computeDays, editEntry, shift } from './ledger';

export const ISSUERS = [
  { id: 'hyundai', name: '현대카드', hint: '현대' }, { id: 'hana', name: '하나카드', hint: '하나' }, { id: 'woori', name: '우리카드', hint: '우리' },
  { id: 'shinhan', name: '신한카드', hint: '신한' }, { id: 'samsung', name: '삼성카드', hint: '삼성' }, { id: 'kb', name: 'KB국민카드', hint: '국민' },
  { id: 'lotte', name: '롯데카드', hint: '롯데' }, { id: 'nh', name: 'NH농협카드', hint: '농협' }, { id: 'bc', name: 'BC카드', hint: 'BC' },
];
export const emptyBook: CardBook = { cards: [], purchases: [], notices: [] };
const edit = (l: Ledger, change: (b: CardBook) => Partial<CardBook>): Ledger => {
  const book = l.book ?? emptyBook;
  return { ...l, book: { ...book, ...change(book) } };
};

// ---------- 알림 읽기 ----------

export interface Payment {
  cancel: boolean;
  partial: boolean;
  at: string;
  /** 글에 결제 시각이 적혀 있는지 */
  timed: boolean;
  merchant: string;
  amount: number | null;
  foreign?: { currency: string; amount: number };
  months: number;
}

const AMOUNT = /(\d[\d,]*)\s*원/;
const FOREIGN = /\b(USD|JPY|EUR|GBP|CNY|HKD|TWD|THB|VND|SGD|AUD|CAD|CHF|PHP|MYR|IDR|NZD)\s*(\d[\d,]*(?:\.\d+)?)/;
const WHEN = /(?:(\d{4})[./-])?(\d{1,2})[./-](\d{1,2})\.?\s+(\d{1,2}):(\d{2})/;
const STATE = /승인\s*취소|취소\s*승인|부분\s*취소|(?:일반|결제|매출|해외)?(?:승인|취소)/;
const ISSUER = /^(KEB)?(현대|하나|우리|신한|삼성|국민|KB|롯데|농협|NH|BC)$/;
const NOISE = /^(일시불|할부|\d+개월|(일반|결제|매출|해외)?(승인|취소|승인취소|취소승인)|부분취소|해외|국내|결제|결제금액|신용|금액|알림|안내|이용|이용내역|내역|카드|앱|\S*카드)$/;

/**
 * 카드 앱 알림에서 결제 하나를 읽는다. 결제가 아니면 null, 거절된 결제면 'declined'.
 * 누적 금액은 결제일에 나가는 돈과 다르므로 가장 먼저 걷어낸다.
 */
export function readNotice(raw: string, received: string): Payment | 'declined' | null {
  const text = raw
    .replace(/\(?청구\s*금액과\s*상이.*/g, ' ')
    .replace(/(누적|잔여\s*한도|잔액|한도)[^\d\n/]{0,12}-?\d[\d,]*\s*원?/g, ' ')
    .replace(/[\u00a0\u3000]/g, ' ');
  if (/거절|미승인|승인\s*불가|한도\s*초과/.test(text)) return 'declined';
  if (/광고|계좌이체|송금|입금|환전|예정\s*금액|청구\s*금액|명세서|체크\s*(카드|승인|\()/.test(text)) return null;

  const won = AMOUNT.exec(text);
  const money = FOREIGN.exec(text);
  const when = WHEN.exec(text);
  if (!won && !money) return null;
  if (!/승인|취소|일시불|할부|\d+\s*개월/.test(text) && !(when && /결제/.test(text))) return null;

  let at = received.slice(0, 16);
  if (when) {
    const [, y, mo, d, h, mi] = when;
    const tail = `${mo.padStart(2, '0')}-${d.padStart(2, '0')}T${h.padStart(2, '0')}:${mi}`;
    // 연도가 없으면 받은 때의 연도. 1월에 받은 12월 결제는 작년 것이다
    const year = Number(received.slice(0, 4));
    const guess = `${y ?? year}-${tail}`;
    at = !y && guess.slice(0, 10) > shift(received.slice(0, 10), 1) ? `${year - 1}-${tail}` : guess;
    if (Number.isNaN(parseISO(at).getTime())) return null;
  }

  const strip = (s: string) =>
    s.replace(WHEN, ' ').replace(AMOUNT, ' ').replace(FOREIGN, ' ').replace(/\[[^\]]*\]/g, ' ').replace(/(신용|체크)\([^)]*\)/g, ' ').replace(/\(일시불\)|\(\d+개월\)/g, ' ')
      .split(/\s+/).filter((w) => { const bare = w.replace(/^[·,.:\-\[\]()]+|[·,.:\-\[\]()]+$/g, ''); return bare && !NOISE.test(bare); })
      .filter((w, i, all) => i > 0 || all.length === 1 || !ISSUER.test(w))
      .join(' ').replace(/^[·,\s]+|[·,*\s]+$/g, '').replace(/_\d+$/, '');
  const parts = text.replace(WHEN, (m) => `${m} `).replace(/(\d)\/(\d)/g, '$1.$2').split(/[\n/]/).filter((s) => s.trim());
  const plain = parts.filter((s) => !STATE.test(s.replace(/\[[^\]]*\]/g, '')));
  const stated = parts.filter((s) => !plain.includes(s));
  // 「현대 네이버 승인 9,200원 일시불, 3.1 18:30 가게」처럼 승인 앞은 카드 이름이고 뒤가 가게다
  const merchant = [...plain, ...stated.map((s) => s.replace(new RegExp(`^.*?(${STATE.source})`), '')), ...stated].map(strip).find(Boolean) ?? '';

  const n = (s: string) => Number(s.replace(/,/g, ''));
  return {
    cancel: /취소/.test(text), partial: /부분\s*취소/.test(text), at, timed: !!when, merchant,
    amount: won ? n(won[1]) : null,
    foreign: won || !money ? undefined : { currency: money[1], amount: n(money[2]) },
    months: Math.max(1, Number(/(\d{1,2})\s*개월/.exec(text)?.[1] ?? 1)),
  };
}

// ---------- 받은 알림을 장부에 넣기 ----------

export interface InboxRow {
  id: string;
  card: string;
  message: string;
  /** 외화 1단위의 원화 값 */
  fx: number | null;
  received_at: string;
}

export function markOf(text: string): string {
  let h = 5381;
  for (const c of text.replace(/\s+/g, '')) h = (Math.imul(h, 33) ^ c.codePointAt(0)!) >>> 0;
  return h.toString(36);
}
const minutes = (a: string, b: string) => (parseISO(a).getTime() - parseISO(b).getTime()) / 60000;
const alike = (a: string, b: string) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));

/** 같은 줄을 몇 번 넣어도 결과가 같다. 저장이 끝난 뒤에 지우므로 다시 받을 수 있기 때문이다. */
export function receive(l: Ledger, rows: InboxRow[]): Ledger {
  if (!l.book) return l;
  let { purchases, notices } = l.book;
  for (const row of [...rows].sort((a, b) => a.received_at.localeCompare(b.received_at))) {
    // 지운 카드의 단축어가 아직 보내는 것
    if (!l.book.cards.some((c) => c.id === row.card)) continue;
    const received = format(new Date(row.received_at), "yyyy-MM-dd'T'HH:mm");
    if (notices.some((n) => n.id === row.id) || purchases.some((p) => p.id === row.id || p.canceled?.startsWith(row.id))) continue;
    const pay = readNotice(row.message, received);
    if (pay === 'declined') continue;
    if (!pay) {
      notices = [...notices, { id: row.id, cardId: row.card, at: received, text: row.message }];
      continue;
    }
    const mark = markOf(row.message);
    const repeated = (m: string | undefined, at: string) => m === mark && (pay.timed || Math.abs(minutes(at, pay.at)) <= 10);
    const mine = purchases.filter((p) => p.cardId === row.card && !isFix(p));
    if (mine.some((p) => repeated(p.mark, p.at) || (p.canceled?.split('|')[1] === mark))) continue;

    const foreign = pay.foreign && `${pay.foreign.currency} ${pay.foreign.amount.toLocaleString('en-US')}`;
    const amount = pay.amount ?? Math.round(pay.foreign!.amount * (row.fx ?? 0));
    const equal = (p: Purchase) => (foreign ? p.foreign === foreign : p.amount === amount);
    const item: Purchase = { id: row.id, cardId: row.card, at: pay.at, merchant: pay.merchant, amount, months: pay.months, ...(foreign && { foreign }), mark };
    const canceled = `${row.id}|${mark}`;

    if (!pay.cancel) {
      // 취소 알림이 승인보다 먼저 도착했을 수도 있다
      const early = mine.find((p) => p.orphan && equal(p) && alike(p.merchant, item.merchant) && minutes(p.at, item.at) >= 0 && minutes(p.at, item.at) < 1440);
      purchases = early
        ? purchases.map((p) => (p === early ? { ...item, canceled: early.canceled } : p))
        : [...purchases, item];
      continue;
    }
    const before = mine.filter((p) => !p.canceled && p.at <= pay.at).sort((a, b) => b.at.localeCompare(a.at));
    const sameShop = before.filter((p) => alike(p.merchant, item.merchant));
    const sameAmount = before.filter(equal);
    const target = sameShop.find(equal) ?? (sameAmount.length === 1 ? sameAmount[0] : undefined);
    const larger = pay.partial && !foreign ? sameShop.find((p) => p.amount > amount) : undefined;
    if (target) purchases = purchases.map((p) => (p === target ? { ...p, canceled } : p));
    else {
      if (larger) purchases = purchases.map((p) => (p === larger ? { ...p, amount: p.amount - amount } : p));
      purchases = [...purchases, { ...item, canceled, orphan: true }];
    }
  }
  return purchases === l.book.purchases && notices === l.book.notices ? l : { ...l, book: { ...l.book, purchases, notices } };
}

// ---------- 바꾸기 ----------

const distance = (a: string, b: string) => Math.abs(minutes(`${a}T00:00`, `${b}T00:00`)) / 1440;

/** 다음에 나갈 카드값. later는 이용 기간이 이미 끝났을 때, 지금 쓰는 돈이 쌓이는 그다음 결제일이다. */
export function outlook(l: Ledger, card: Card, today: string) {
  const totals = billTotals(l.book);
  const id = cardRuleId(card.id);
  // 휴일에 밀려 다른 날 빠져나갔거나 날짜를 고친 카드값도 찾는다
  const find = (date: string) =>
    computeDays(l, date, date, today).get(date)!.entries.find((e) => e.recurringId === id) ??
    l.transactions.find((t) => t.recurringId === id && distance(t.date, date) <= 10);
  let date = nextPayDate(card, today);
  let entry = find(date);
  if (entry && (entry.date < today || l.anchor.settled.includes(entry.id))) {
    date = nextPayDate(card, shift(date, 1));
    entry = find(date);
  }
  const { spent } = billFor(card, date, 0, totals, today);
  const open = payDateFor(card, today);
  return {
    date, spent, amount: entry?.amount ?? spent, inCalendar: entry ? entry.isActive : !spent && !card.expected,
    later: open > date ? { date: open, spent: billFor(card, open, 0, totals, today).spent } : null,
  };
}

/** 이미 지나간 카드값을 그때 금액으로 굳힌다. 카드 설정을 바꿔도 지난 잔고가 달라지지 않게 한다. */
function freeze(l: Ledger, cardId: string, through: string, today: string): Ledger {
  let next = l;
  const from = l.book?.cards.find((c) => c.id === cardId)?.start;
  if (!from || from > through) return next;
  for (const day of computeDays(l, from, through, today).values()) {
    for (const e of day.entries) if (e.dynamic && e.recurringId === cardRuleId(cardId)) next = editEntry(next, e, e);
  }
  return next;
}
const dropFuture = (l: Ledger, cardId: string, from: string): Ledger => {
  const gone = (x: { recurringId?: string; date: string }) => x.recurringId === cardRuleId(cardId) && x.date >= from;
  return { ...l, transactions: l.transactions.filter((t) => !gone(t)), exceptions: l.exceptions.filter((e) => !gone(e)) };
};

/** 카드를 저장한다. ruleId는 새 카드가 넘겨받을 반복 카드값이다. */
export function saveCard(l: Ledger, card: Card, ruleId: string | null, today: string): Ledger {
  const old = l.book?.cards.find((c) => c.id === card.id);
  let next = l;
  let start = today;
  if (old) {
    const moved = old.payDay !== card.payDay;
    next = freeze(l, card.id, moved ? today : shift(today, -1), today);
    if (moved) {
      start = shift(today, 1);
      next = dropFuture(next, card.id, start);
    } else if (old.start && old.start > today) start = old.start;
  } else if (ruleId) {
    next = absorbRules(l, card.id, [ruleId], today);
    // 날짜가 옮겨지면 예전 날짜에 맞춰 따로 고쳐 둔 앞으로의 카드값은 겹치므로 지운다
    if (Number(l.rules.find((r) => r.id === ruleId)?.startDate.slice(8)) !== card.payDay) next = dropFuture(next, card.id, today);
  }
  const saved = { ...card, ruleIds: [], start };
  return edit(next, (b) => ({ cards: old ? b.cards.map((c) => (c.id === card.id ? saved : c)) : [...b.cards, saved] }));
}

/** 지난 카드값은 기록으로 남고 앞으로의 카드값은 달력에서 사라진다 */
export const removeCard = (l: Ledger, id: string, today: string) => edit(dropFuture(freeze(l, id, shift(today, -1), today), id, today), (b) => ({
  cards: b.cards.filter((c) => c.id !== id), purchases: b.purchases.filter((p) => p.cardId !== id), notices: b.notices.filter((n) => n.cardId !== id),
}));

/** 이 결제일에 대해 직접 고쳐 둔 차이 */
export const fixFor = (l: Ledger, card: Card, payDate: string) =>
  l.book?.purchases.find((p) => isFix(p) && p.cardId === card.id && payDateFor(card, p.at.slice(0, 10)) === payDate);

/** 지금까지 쓴 금액을 total로 맞춘다. 차이만 기록하므로 이후에 받는 결제는 계속 더해진다. null이면 고친 것을 없앤다. */
export function fixSpent(l: Ledger, card: Card, payDate: string, total: number | null, now: string): Ledger {
  const old = fixFor(l, card, payDate);
  const today = now.slice(0, 10);
  // 달력에서 따로 고쳐 둔 카드값이 있으면 새 금액이 가려진다. 은행에서 이미 빠져나간 것은 그대로 둔다
  const paid = new Set([...l.anchor.settled, ...(l.book?.bankLog ?? []).map((i) => i.id)]);
  const manual = l.transactions.find((t) => t.recurringId === cardRuleId(card.id) && t.date >= today && distance(t.date, payDate) <= 10 && !paid.has(t.id));
  const shown = !manual ? l : {
    ...l,
    transactions: l.transactions.filter((t) => t !== manual),
    exceptions: l.exceptions.filter((e) => !(e.recurringId === manual.recurringId && e.date === payDate)),
  };
  const clean = old ? removePurchase(shown, old.id) : shown;
  if (total === null) return clean;
  const spent = billFor(card, payDate, 0, billTotals(clean.book), today).spent;
  const { to } = periodOf(card, payDate);
  const fix: Purchase = {
    id: `fix-${card.id}-${payDate.slice(0, 7)}`, cardId: card.id, merchant: '직접 맞춘 금액', months: 1, amount: total - spent,
    at: to < today ? `${to}T23:59` : now,
  };
  return savePurchase(clean, fix);
}

export const savePurchase = (l: Ledger, p: Purchase, noticeId?: string) => edit(l, (b) => ({
  purchases: b.purchases.some((x) => x.id === p.id) ? b.purchases.map((x) => (x.id === p.id ? p : x)) : [...b.purchases, p],
  notices: b.notices.filter((n) => n.id !== noticeId),
}));
export const removePurchase = (l: Ledger, id: string) => edit(l, (b) => ({ purchases: b.purchases.filter((p) => p.id !== id) }));
export const removeNotice = (l: Ledger, id: string) => edit(l, (b) => ({ notices: b.notices.filter((n) => n.id !== id) }));
export const setKey = (l: Ledger, key: string) => edit(l, () => ({ key }));
export const newKey = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
