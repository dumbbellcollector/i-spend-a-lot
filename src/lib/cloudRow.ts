import CryptoJS from 'crypto-js';
import pako from 'pako';
import type { Anchor, CardBook, Ledger, RecurringException, RecurringTransaction, Transaction } from '../types';
import { adoptCards, balanceOn, fromLegacy, legacyNet, normalizeTransactions } from './ledger';

/**
 * user_sync 테이블 한 줄과 Ledger를 서로 변환한다.
 *
 * 테이블 구조는 예전 앱과 같다. 잔고 기준점은 예외 목록 안에 META 항목으로 넣는데,
 * 예전 앱도 이 항목을 건드리지 않고 그대로 저장하므로 두 버전을 섞어 써도 데이터가 깨지지 않는다.
 *
 * 주의: 키가 공개 코드에서 만들어지므로 이 암호화는 가림막일 뿐이다. 실제 접근 제어는 Supabase RLS가 한다.
 */
const SALT = 'cashflow_secure_salt_987234_app_salt';
const META = '__meta__:';

export interface CloudRow {
  user_id: string;
  initial_balance_enc: string;
  transactions_enc: string;
  recurring_transactions_enc: string;
  recurring_exceptions_enc: string;
  /** 카드 탭의 내용 전체. 건수가 많아 한 덩어리로 압축한다. 예전 앱은 이 칸을 건드리지 않는다 */
  cards_enc?: string | null;
  updated_at: string;
}

const squeeze = (book: CardBook) => {
  let binary = '';
  for (const b of pako.deflate(JSON.stringify(book))) binary += String.fromCharCode(b);
  return btoa(binary);
};
const unsqueeze = (s: string): CardBook => JSON.parse(pako.inflate(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), { to: 'string' }));

const keyFor = (userId: string) => CryptoJS.SHA256(userId + SALT).toString();

function codec(userId: string) {
  const key = keyFor(userId);
  const enc = (v: string | number | undefined) => (v === undefined || v === '' ? '' : CryptoJS.AES.encrypt(String(v), key).toString());
  // 실패를 조용히 넘기면 빈 데이터로 덮어쓸 수 있으므로 반드시 오류를 낸다
  const dec = (v: string | null | undefined) => {
    if (!v) return '';
    const text = CryptoJS.AES.decrypt(v, key).toString(CryptoJS.enc.Utf8);
    if (!text) throw new Error('클라우드 데이터를 읽지 못했어요');
    return text;
  };
  const num = (v: string) => {
    const n = Number(dec(v) || 0);
    if (Number.isNaN(n)) throw new Error('클라우드 데이터를 읽지 못했어요');
    return n;
  };
  return { enc, dec, num };
}

export function encodeRow(userId: string, l: Ledger, today: string): CloudRow {
  const { enc } = codec(userId);
  // 예전 앱에서 열어도 오늘 잔고가 같게 보이는 "기초 자산"
  const legacy = (balanceOn(l, today) ?? l.anchor.balance) - legacyNet(l, today);
  const meta: RecurringException = { recurringId: META + JSON.stringify({ ...l.anchor, legacy }), date: l.anchor.date };
  return {
    user_id: userId,
    initial_balance_enc: enc(legacy),
    transactions_enc: JSON.stringify(
      l.transactions.map((t) => ({
        id: t.id, date: enc(t.date), type: enc(t.type), amount: enc(t.amount), memo: enc(t.memo),
        isActive: t.isActive, isRecurring: t.isRecurring, recurringId: t.recurringId ? enc(t.recurringId) : undefined,
      })),
    ),
    recurring_transactions_enc: JSON.stringify(
      l.rules.map((r) => ({
        id: r.id, type: enc(r.type), amount: enc(r.amount), memo: enc(r.memo), startDate: enc(r.startDate),
        endDate: r.endDate ? enc(r.endDate) : undefined, frequency: enc(r.frequency),
        customInterval: r.customInterval ? enc(r.customInterval) : undefined,
      })),
    ),
    recurring_exceptions_enc: JSON.stringify(
      [...l.exceptions, meta].map((e) => ({ recurringId: enc(e.recurringId), date: enc(e.date), isActive: e.isActive, isDeleted: e.isDeleted })),
    ),
    cards_enc: l.book ? enc(squeeze(l.book)) : null,
    updated_at: new Date().toISOString(),
  };
}

export function decodeRow(row: CloudRow, today: string): Ledger {
  const { dec, num } = codec(row.user_id);
  const list = (s: string | null): any[] => (s ? JSON.parse(s) : []);
  const initial = num(row.initial_balance_enc);
  const transactions: Transaction[] = list(row.transactions_enc).map((t) => ({
    id: t.id, date: dec(t.date), type: dec(t.type) as Transaction['type'], amount: num(t.amount), memo: dec(t.memo),
    isActive: t.isActive, isRecurring: t.isRecurring, recurringId: t.recurringId ? dec(t.recurringId) : undefined,
  }));
  const rules: RecurringTransaction[] = list(row.recurring_transactions_enc).map((r) => ({
    id: r.id, type: dec(r.type) as RecurringTransaction['type'], amount: num(r.amount), memo: dec(r.memo), startDate: dec(r.startDate),
    endDate: r.endDate ? dec(r.endDate) : undefined, frequency: dec(r.frequency) as RecurringTransaction['frequency'],
    customInterval: r.customInterval ? num(r.customInterval) : undefined,
  }));
  const all: RecurringException[] = list(row.recurring_exceptions_enc).map((e) => ({
    recurringId: dec(e.recurringId), date: dec(e.date), isActive: e.isActive, isDeleted: e.isDeleted,
  }));
  const exceptions = all.filter((e) => !e.recurringId.startsWith(META));
  const metaRow = all.find((e) => e.recurringId.startsWith(META));
  const meta = metaRow && (JSON.parse(metaRow.recurringId.slice(META.length)) as Anchor & { legacy: number });

  const cards = row.cards_enc ? { book: unsqueeze(dec(row.cards_enc)) } : {};

  // 기준점이 없거나, 예전 앱에서 기초 자산을 바꿨으면 예전 방식의 값을 믿는다
  if (!meta || meta.legacy !== initial) return adoptCards(fromLegacy(initial, { transactions, rules, exceptions, ...cards }, today));
  const { legacy: _, ...anchor } = meta;
  return adoptCards({ anchor, transactions: normalizeTransactions(transactions), rules, exceptions, ...cards });
}
