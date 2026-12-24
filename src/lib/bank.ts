import { format, parseISO } from 'date-fns';
import type { BankItem, Entry, Ledger, Transaction, TransactionType } from '../types';
import { emptyBook, markOf, type InboxRow } from './cards';
import { computeDays, shift } from './ledger';

export const BANKS = [
  { id: 'bank-kb', name: '국민은행', app: 'KB스타뱅킹' },
  { id: 'bank-toss', name: '토스뱅크', app: '토스' },
];
export const bankOf = (id: string) => BANKS.find((b) => b.id === id);

// ---------- 알림 읽기 ----------

export interface Transfer {
  type: TransactionType;
  amount: number;
  at: string;
  timed: boolean;
  memo: string;
}

const TITLE = /(입금|출금)\s*([\d,]+)\s*원|([\d,]+)\s*원(?:이|을)?\s*(입금|출금)/;
const WHEN = /(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/;

/** 은행 앱 알림에서 입출금 하나를 읽는다. 확실하지 않으면 null */
export function readTransfer(text: string, received: string): Transfer | null {
  if (/예정|실패|취소|부족|거절|불가/.test(text)) return null;
  const title = TITLE.exec(text);
  if (!title) return null;
  const amount = Number((title[2] ?? title[3]).replace(/,/g, ''));
  if (!amount) return null;
  const type = (title[1] ?? title[4]) === '입금' ? 'income' : 'expense';

  // 토스 앱은 다른 은행 통장의 알림도 보낼 수 있다. 그 은행도 연결했으면 두 번 들어가므로 직접 확인하게 한다
  const own = /내\s+(\S+)\s+통장/.exec(text)?.[1];
  if (own && own !== '토스뱅크') return null;

  let at = received;
  const when = WHEN.exec(text);
  if (when) {
    const [, mo, d, h, mi] = when;
    const tail = `${mo.padStart(2, '0')}-${d.padStart(2, '0')}T${h.padStart(2, '0')}:${mi}`;
    const year = Number(received.slice(0, 4));
    at = `${year}-${tail}`;
    if (at.slice(0, 10) > shift(received.slice(0, 10), 1)) at = `${year - 1}-${tail}`;
    if (Number.isNaN(parseISO(at).getTime())) return null;
  }

  const rest = text.replace(TITLE, '\n').replace(WHEN, ' ').replace(/잔액\s*-?[\d,]+\s*원?/g, ' ');
  const arrow = rest.split(/→|->/);
  let memo: string;
  if (arrow.length === 2) memo = arrow[type === 'income' ? 0 : 1];
  else {
    const words = rest.replace(/(^|\s)[\d,]+(?=\s|$)/g, ' ').split(/\s+/).filter(Boolean);
    // '홍길동 전자금융입금'에서 거래 종류는 뺀다
    if (words.length > 1 && /(입금|출금|이체|대체|결제)$/.test(words[words.length - 1])) words.pop();
    memo = words.join(' ');
  }
  return { type, amount, at, timed: !!when, memo: memo.replace(/\*{2,}/g, '').replace(/\s+/g, ' ').trim() };
}

// ---------- 예정해 둔 내역과 맞추기 ----------

const core = (s: string) =>
  s.replace(/급여|상여|월급여/g, '월급').replace(/주식회사|\(주\)|카드값|카드|대금|요금|자동이체|이체|납부|[^가-힣A-Za-z0-9]/g, '').toUpperCase();

/** 'same'이면 같은 돈이 확실하고, 'ask'면 물어봐야 한다 */
function compare(memo: string, amount: number, e: Entry): 'same' | 'ask' | null {
  const [a, b] = [core(memo), core(e.memo)];
  const equal = a.length > 1 && a === b;
  const named = equal || (a.length > 1 && b.length > 1 && (a.includes(b) || b.includes(a)));
  const gap = Math.abs(e.amount - amount) / Math.max(e.amount, amount, 1);
  if (named && gap <= 0.2) return 'same';
  // 카드값은 예상과 많이 다를 수 있으므로 이름이 똑같으면 믿는다
  if (equal) return e.card ? 'same' : 'ask';
  return gap <= 0.05 ? 'ask' : null;
}

const WINDOW = 5; // 연휴로 밀리는 날까지
function findPlan(l: Ledger, t: Transfer, now: string) {
  const day = t.at.slice(0, 10);
  const fromBank = new Set(l.book?.bankLog?.map((i) => i.id));
  const from = [shift(day, -WINDOW), l.anchor.date].sort()[1];
  const to = shift(day, WINDOW);
  if (from > to) return null;
  const distance = (d: string) => Math.abs(parseISO(d).getTime() - parseISO(day).getTime());
  return [...computeDays(l, from, to, now).entries()]
    .flatMap(([date, d]) => d.entries.map((entry) => ({ date, entry })))
    .filter(({ entry: e }) => e.type === t.type && e.isActive && !e.settled && !fromBank.has(e.id))
    .flatMap((c) => { const verdict = compare(t.memo, t.amount, c.entry); return verdict ? [{ ...c, verdict }] : []; })
    .sort((a, b) => Number(a.verdict === 'ask') - Number(b.verdict === 'ask') || distance(a.date) - distance(b.date))[0] ?? null;
}

/** 예정 내역을 없애고 실제로 오간 내역이 그 이름과 반복을 물려받는다 */
function replacePlan(l: Ledger, txId: string, plan: Entry): Ledger {
  const take = (t: Transaction): Transaction =>
    t.id === txId ? { ...t, memo: plan.memo || t.memo, ...(plan.recurringId && { recurringId: plan.recurringId, isRecurring: true }) } : t;
  return {
    ...l,
    transactions: l.transactions.filter((t) => plan.dynamic || t.id !== plan.id).map(take),
    exceptions: plan.dynamic
      ? [...l.exceptions.filter((e) => !(e.recurringId === plan.recurringId && e.date === plan.date)), { recurringId: plan.recurringId!, date: plan.date, isDeleted: true }]
      : l.exceptions,
  };
}

const setLog = (l: Ledger, change: (list: BankItem[]) => BankItem[]): Ledger => {
  const book = l.book ?? emptyBook;
  return { ...l, book: { ...book, bankLog: change(book.bankLog ?? []) } };
};

// ---------- 받은 알림을 장부에 넣기 ----------

const minutes = (a: string, b: string) => Math.abs(parseISO(a).getTime() - parseISO(b).getTime()) / 60000;

/** receive와 같이, 같은 줄을 몇 번 넣어도 결과가 같다 */
export function receiveBank(l: Ledger, rows: InboxRow[], now?: string): Ledger {
  let next = l;
  for (const row of [...rows].sort((a, b) => a.received_at.localeCompare(b.received_at))) {
    if (!next.book?.banks?.some((b) => b.id === row.card)) continue;
    const received = format(new Date(row.received_at), "yyyy-MM-dd'T'HH:mm");
    const log = next.book.bankLog ?? [];
    if (log.some((i) => i.id === row.id) || next.book.notices.some((n) => n.id === row.id)) continue;
    const t = readTransfer(row.message, received);
    if (!t) {
      next = { ...next, book: { ...next.book, notices: [...next.book.notices, { id: row.id, cardId: row.card, at: received, text: row.message }] } };
      continue;
    }
    const mark = markOf(row.message);
    if (log.some((i) => i.bankId === row.card && i.mark === mark && (t.timed || minutes(i.at, t.at) <= 1))) continue;

    const { anchor } = next;
    const included = (at: string) => at.slice(0, 10) < anchor.date || (!!anchor.at && at <= anchor.at);
    const day = t.at.slice(0, 10);
    const item: BankItem = { id: row.id, bankId: row.card, at: t.at, type: t.type, amount: t.amount, mark };
    // 연결한 통장끼리 옮긴 돈은 합이 0이라 양쪽 모두 계산에서 뺀다
    const pair = log.find((i) => !i.pair && i.bankId !== row.card && i.type !== t.type && i.amount === t.amount
      && minutes(i.at, t.at) <= 10 && included(i.at) === included(t.at)
      && next.transactions.some((x) => x.id === i.id && x.isActive && !x.recurringId));
    const plan = pair ? null : findPlan(next, t, now ?? received.slice(0, 10));
    const tx: Transaction = {
      id: row.id, date: day, type: t.type, amount: t.amount, isActive: !pair,
      memo: pair ? '내 통장끼리 이체' : t.memo || `${bankOf(row.card)?.name ?? '은행'} ${t.type === 'income' ? '입금' : '출금'}`,
    };
    next = {
      ...next,
      transactions: [...next.transactions.map((x) => (x.id === pair?.id ? { ...x, isActive: false, memo: tx.memo } : x)), tx],
      anchor: day === anchor.date && included(t.at) ? { ...anchor, settled: [...anchor.settled, row.id] } : anchor,
    };
    if (plan?.verdict === 'same') next = replacePlan(next, row.id, plan.entry);
    if (pair) item.pair = pair.id;
    if (plan?.verdict === 'ask') item.ask = { id: plan.entry.id, date: plan.date };
    const old = shift(day, -90);
    next = setLog(next, (list) => [...list.filter((i) => i.at >= old).map((i) => (i.id === pair?.id ? { ...i, pair: row.id, ask: undefined } : i)), item]);
  }
  return next;
}

// ---------- 확인할 것 ----------

/** 예정 내역과 같은 돈인지 물어볼 것. 그 사이 어느 한쪽이 지워졌으면 묻지 않는다 */
export function questions(l: Ledger, now?: string): { item: BankItem; tx: Transaction; plan: Entry }[] {
  return (l.book?.bankLog ?? []).flatMap((item) => {
    if (!item.ask) return [];
    const tx = l.transactions.find((t) => t.id === item.id);
    const plan = computeDays(l, item.ask.date, item.ask.date, now).get(item.ask.date)!.entries.find((e) => e.id === item.ask!.id);
    return tx?.isActive && plan?.isActive && !plan.settled ? [{ item, tx, plan }] : [];
  });
}
export const bankNotices = (l: Ledger) => l.book?.notices.filter((n) => n.cardId.startsWith('bank-')) ?? [];

export function answer(l: Ledger, id: string, same: boolean, now?: string): Ledger {
  const q = questions(l, now).find((x) => x.item.id === id);
  const done = q && same ? replacePlan(l, id, q.plan) : l;
  return setLog(done, (list) => list.map((i) => (i.id === id ? { ...i, ask: undefined } : i)));
}

export function connectBank(l: Ledger, id: string): Ledger {
  const book = l.book ?? emptyBook;
  return book.banks?.some((b) => b.id === id) ? l : { ...l, book: { ...book, banks: [...(book.banks ?? []), { id }] } };
}
/** 이미 들어온 내역은 남긴다 */
export const disconnectBank = (l: Ledger, id: string): Ledger =>
  l.book ? { ...l, book: { ...l.book, banks: l.book.banks?.filter((b) => b.id !== id), notices: l.book.notices.filter((n) => n.cardId !== id) } } : l;
