import { addDays, addMonths, format, getDaysInMonth, parseISO, startOfMonth } from 'date-fns';
import type { Card, CardBook, Purchase } from '../types';

/** 카드를 쓴 날과 결제일의 관계. 모든 날짜는 yyyy-MM-dd */
const key = (d: Date) => format(d, 'yyyy-MM-dd');
const shift = (day: string, n: number) => key(addDays(parseISO(day), n));
const inMonth = (day: string, n: number, wanted: number) => {
  const m = addMonths(startOfMonth(parseISO(day)), n);
  return `${format(m, 'yyyy-MM')}-${String(Math.min(wanted, getDaysInMonth(m))).padStart(2, '0')}`;
};
type Cycle = Pick<Card, 'payDay' | 'closeDay'>;

/** 이날 쓴 돈이 나가는 결제일 */
export function payDateFor(c: Cycle, day: string): string {
  const close = inMonth(day, 0, c.closeDay) >= day ? inMonth(day, 0, c.closeDay) : inMonth(day, 1, c.closeDay);
  return inMonth(close, 0, c.payDay) > close ? inMonth(close, 0, c.payDay) : inMonth(close, 1, c.payDay);
}

/** 이 결제일에 나가는 돈을 쓴 기간 */
export function periodOf(c: Cycle, payDate: string): { from: string; to: string } {
  const n = inMonth(payDate, 0, c.closeDay) < payDate ? 0 : -1;
  return { from: shift(inMonth(payDate, n - 1, c.closeDay), 1), to: inMonth(payDate, n, c.closeDay) };
}

/** 이날(포함) 이후 첫 결제일 */
export const nextPayDate = (c: Cycle, day: string) =>
  inMonth(day, 0, c.payDay) >= day ? inMonth(day, 0, c.payDay) : inMonth(day, 1, c.payDay);

/** 할부는 달마다 나눠 낸다. 나누어떨어지지 않는 돈은 첫 달에 낸다 */
export function shares(p: Pick<Purchase, 'amount' | 'months'>): number[] {
  const n = Math.max(1, p.months);
  const each = Math.floor(p.amount / n);
  return Array.from({ length: n }, (_, i) => (i ? each : p.amount - each * (n - 1)));
}

/** 사용자가 '지금까지 쓴 금액'을 고친 차이. 음수일 수도 있다 */
export const isFix = (p: Pick<Purchase, 'id'>) => p.id.startsWith('fix-');
/** 달력에서 카드값이 쓰는 반복 id */
export const cardRuleId = (cardId: string) => `card-${cardId}`;

export type Totals = Map<string, number>;
const FIXED = '|fixed';
const slot = (cardId: string, payDate: string) => `${cardId}|${payDate.slice(0, 7)}`;

/** 카드별, 결제하는 달별 합계 */
export function billTotals(book?: CardBook): Totals {
  const totals: Totals = new Map();
  const cards = new Map(book?.cards.map((c) => [c.id, c]));
  for (const p of book?.purchases ?? []) {
    const card = cards.get(p.cardId);
    if (!card || p.canceled) continue;
    const first = payDateFor(card, p.at.slice(0, 10));
    if (isFix(p)) totals.set(slot(card.id, first) + FIXED, 1);
    shares(p).forEach((amount, i) => {
      const k = slot(card.id, inMonth(first, i, card.payDay));
      totals.set(k, (totals.get(k) ?? 0) + amount);
    });
  }
  return totals;
}

/**
 * 결제일에 나갈 금액. 이용 기간이 끝나고 처음부터 기록됐으면 쓴 금액을 그대로 믿는다.
 * 그 전에는 앞으로 더 쓸 돈이 있으므로 예상 금액과 쓴 금액 중 큰 쪽이다.
 */
export function billFor(card: Card, payDate: string, expected: number, totals: Totals, now: string) {
  const spent = totals.get(slot(card.id, payDate)) ?? 0;
  const { from, to } = periodOf(card, payDate);
  const closed = to < now;
  // 직접 고친 금액은 빠진 것이 없다고 본다
  const fixed = totals.has(slot(card.id, payDate) + FIXED);
  const complete = fixed || card.since <= from;
  const sure = closed && complete && (fixed || spent > 0);
  const amount = sure ? spent : Math.max(expected, spent);
  return { spent, amount, closed, complete, estimated: amount !== spent };
}

/**
 * 결제일을 고르면 채워 주는 마감일. 카드사 표에서 확인한 날(현대 1·5·12·15·25일, 하나 1·5·15일)에 맞춘 식이고
 * 나머지는 어림이라 사용자가 명세서를 보고 고칠 수 있어야 한다.
 */
export function usualCloseDay(issuer: string, payDay: number): number {
  const lastDayAt = issuer === 'hyundai' ? 12 : issuer === 'hana' ? 13 : 14;
  if (payDay === lastDayAt) return 31;
  if (payDay > lastDayAt) return payDay - lastDayAt;
  return Math.min(31, payDay + (issuer === 'hyundai' ? 18 : 17));
}
