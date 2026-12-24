import { format, parseISO } from 'date-fns';
import type { Card, CardBook, Ledger, Purchase, RecurringTransaction } from '../types';
import { billFor, billTotals, nextPayDate, payDateFor } from './billing';
import { addRule, changeRule, computeDays, shift, upcoming } from './ledger';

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
    const mine = purchases.filter((p) => p.cardId === row.card);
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

export const cardRule = (l: Ledger, card: Card, today: string): { rule: RecurringTransaction; next: string } | null => {
  for (const rule of l.rules) {
    const next = card.ruleIds.includes(rule.id) ? upcoming(l, rule, today) : null;
    if (next) return { rule, next };
  }
  return null;
};

/** 다음에 나갈 카드값. later는 이용 기간이 이미 끝났을 때, 지금 쓰는 돈이 쌓이는 그다음 결제일이다. */
export function outlook(l: Ledger, card: Card, today: string) {
  const totals = billTotals(l.book);
  const date = cardRule(l, card, today)?.next ?? nextPayDate(card, today);
  const entry = computeDays(l, date, date, today).get(date)!.entries.find((e) => e.recurringId && card.ruleIds.includes(e.recurringId));
  const { spent } = billFor(card, date, 0, totals, today);
  const open = payDateFor(card, today);
  return {
    date, spent, amount: entry?.amount ?? spent, inCalendar: !!entry?.isActive,
    later: open > date ? { date: open, spent: billFor(card, open, 0, totals, today).spent } : null,
  };
}

/** 카드를 저장하고, 달력에 들어갈 반복 카드값을 결제일과 예상 금액에 맞춘다. ruleId가 없으면 새로 만든다. */
export function saveCard(l: Ledger, card: Card, ruleId: string | null, expected: number, today: string): Ledger {
  const start = nextPayDate(card, shift(today, 1));
  let next = l;
  const rule = l.rules.find((r) => r.id === ruleId);
  let id = ruleId;
  if (!rule) {
    next = addRule(l, { type: 'expense', amount: expected, memo: card.name, startDate: start, frequency: 'monthly' });
    id = next.rules[next.rules.length - 1].id;
  }
  const saved = { ...card, ruleIds: card.ruleIds.includes(id!) ? card.ruleIds : [id!] };
  next = edit(next, (b) => ({
    cards: b.cards.some((c) => c.id === card.id) ? b.cards.map((c) => (c.id === card.id ? saved : c)) : [...b.cards, saved],
  }));
  const from = rule && upcoming(l, rule, today);
  if (!rule || !from) return next;
  const moved = parseISO(rule.startDate).getDate() !== card.payDay;
  if (!moved && rule.amount === expected) return next;
  const { id: _, ...values } = rule;
  return changeRule(next, rule.id, from, { ...values, amount: expected, startDate: moved ? start : from });
}

export const removeCard = (l: Ledger, id: string) => edit(l, (b) => ({
  cards: b.cards.filter((c) => c.id !== id), purchases: b.purchases.filter((p) => p.cardId !== id), notices: b.notices.filter((n) => n.cardId !== id),
}));
export const savePurchase = (l: Ledger, p: Purchase, noticeId?: string) => edit(l, (b) => ({
  purchases: b.purchases.some((x) => x.id === p.id) ? b.purchases.map((x) => (x.id === p.id ? p : x)) : [...b.purchases, p],
  notices: b.notices.filter((n) => n.id !== noticeId),
}));
export const removePurchase = (l: Ledger, id: string) => edit(l, (b) => ({ purchases: b.purchases.filter((p) => p.id !== id) }));
export const removeNotice = (l: Ledger, id: string) => edit(l, (b) => ({ notices: b.notices.filter((n) => n.id !== id) }));
export const setKey = (l: Ledger, key: string) => edit(l, () => ({ key }));
export const newKey = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
