import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean, looksLikePayment } from '../api/card';
import type { Card, Ledger, Purchase } from '../src/types';
import { billFor, billTotals, payDateFor, periodOf, shares, usualCloseDay } from '../src/lib/billing';
import * as C from '../src/lib/cards';
import { decodeRow, encodeRow } from '../src/lib/cloudRow';
import * as L from '../src/lib/ledger';

// 이름, 카드번호, 금액은 모두 지어낸 것이다
const NOW = '2026-12-24T18:00';
const read = (text: string, received = NOW) => C.readNotice(clean(text), received);
const pick = (text: string, received = NOW) => {
  const p = read(text, received);
  assert.ok(p && p !== 'declined', text);
  return [p.cancel ? '취소' : '승인', p.amount ?? `${p.foreign!.currency} ${p.foreign!.amount}`, p.merchant, p.at, p.months];
};

test('카드 앱 알림: 가게와 금액을 읽고 누적 금액은 무시한다', () => {
  const cases: [string, unknown[]][] = [
    ['쿠팡\n13,500원 · 일반승인\n홍길동 님, 현대 네이버 승인 일시불, 12/24 1:31\n누적480,127원', ['승인', 13_500, '쿠팡', '2026-12-24T01:31', 1]],
    ['쿠팡\n13,500원 · 일반취소\n홍길동 님, 현대 네이버 승인취소 일시불, 12/24 1:35\n누적466,627원', ['취소', 13_500, '쿠팡', '2026-12-24T01:35', 1]],
    ['현대카드\n홍길동 님, 네이버현대카드 승인 9,200원 일시불, 12/1 18:30 한빛생활산업 누적287,514원', ['승인', 9_200, '한빛생활산업', '2026-12-01T18:30', 1]],
    ['[현대카드]-승인\n홍길*님\n12,000원(일시불)\n스타벅스\n누적:354,220원', ['승인', 12_000, '스타벅스', NOW, 1]],
    ['현대카드\n홍길동 님, 현대카드 승인 300,000원 3개월, 12/23 15:40 가전매장 누적900,000원', ['승인', 300_000, '가전매장', '2026-12-23T15:40', 3]],
    ['결제 39,000 원\n우버택시_0 / 신용(일시불) / 2026.12.19 23:59 / 누적이용금액374,194원 (청구금액과 상이할 수 있습니다.)', ['승인', 39_000, '우버택시', '2026-12-19T23:59', 1]],
    ['결제취소 39,000 원\n우버택시_0 / 신용(일시불) / 2026.12.20 00:10 / 누적이용금액335,194원 (청구금액과 상이할 수 있습니다.)', ['취소', 39_000, '우버택시', '2026-12-20T00:10', 1]],
    ['하나(1*3*)홍*동님 04/06 15:26 씨유역삼 일시불/3,500원/누적-4,645원', ['승인', 3_500, '씨유역삼', '2026-04-06T15:26', 1]],
    ['[일시불.승인(1234)]12/20 17:13\n74,470원 / 누적:1,515,598원\n쿠팡(쿠페이)', ['승인', 74_470, '쿠팡(쿠페이)', '2026-12-20T17:13', 1]],
    ['[일시불.승인취소(1234)]12/20 18:13\n74,470원 / 누적:1,441,128원\n쿠팡(쿠페이)', ['취소', 74_470, '쿠팡(쿠페이)', '2026-12-20T18:13', 1]],
    ['[할부03개월.승인(1234)]12/20 17:13\n90,000원 / 누적:1,515,598원\n가구점', ['승인', 90_000, '가구점', '2026-12-20T17:13', 3]],
    ['[해외.승인(1234)]12/21 18:00\nUSD22\nANTHROPIC*', ['승인', 'USD 22', 'ANTHROPIC', '2026-12-21T18:00', 1]],
    ['우리(4321)승인\n홍*동님\n16,000원 일시불\n09/07 21:18\n푸른들식당\n누적1,234,567원', ['승인', 16_000, '푸른들식당', '2026-09-07T21:18', 1]],
  ];
  for (const [text, want] of cases) assert.deepEqual(pick(text), want, text);
});

test('1월에 받은 12월 결제는 작년 것이다', () => {
  assert.equal(pick('[일시불.승인(1234)]12/31 23:58\n5,000원 / 누적:5,000원\n편의점', '2027-01-01T00:01')[3], '2026-12-31T23:58');
});

test('결제가 아닌 알림은 결제로 넣지 않는다', () => {
  for (const text of ['12월 결제예정금액 1,234,560원 결제일 12/14', '(광고) 5만원 결제 시 5,000원 캐시백', '홍길동님 50,000원 한도 상향 안내', '체크카드 승인 5,000원 12/20 17:13 편의점', '   ']) {
    assert.equal(read(text), null, text);
  }
  assert.equal(read('현대카드 승인거절 30,000원 한도초과 12/20 17:13 편의점'), 'declined');
});

test('서버는 이름과 카드번호를 지우고, 인증번호는 저장하지 않는다', () => {
  const text = clean('홍길동 님, 우리(1234)승인 1234-56**-****-7890 5,000원 홍*동님 하나 1*3* 편의점');
  assert.doesNotMatch(text, /홍|1234|7890|1\*3/);
  assert.match(text, /5,000원.*편의점/);
  assert.equal(looksLikePayment('[현대카드] 인증번호 123456 결제 30,000원'), false);
  assert.equal(looksLikePayment('쿠팡 13,500원 일반승인'), true);
});

// ---------- 결제일 ----------

const cycle = (payDay: number, closeDay: number) => ({ payDay, closeDay });
test('쓴 날에서 결제일을 찾는다', () => {
  assert.equal(payDateFor(cycle(25, 13), '2026-12-13'), '2026-12-25');
  assert.equal(payDateFor(cycle(25, 13), '2026-12-14'), '2027-01-25');
  assert.equal(payDateFor(cycle(1, 19), '2026-12-19'), '2027-01-01');
  assert.equal(payDateFor(cycle(1, 19), '2026-12-20'), '2027-02-01');
  assert.equal(payDateFor(cycle(12, 31), '2027-02-28'), '2027-03-12');
  assert.equal(payDateFor(cycle(12, 31), '2027-03-01'), '2027-04-12');
});

test('이용 기간과 결제일은 1년 내내 서로 맞는다', () => {
  for (let payDay = 1; payDay <= 28; payDay++) {
    for (const closeDay of new Set([1, 13, 28, 29, 30, 31, ...['hyundai', 'hana', 'woori'].map((c) => usualCloseDay(c, payDay))])) {
      const c = cycle(payDay, closeDay);
      for (let day = '2027-01-01'; day < '2028-03-31'; day = L.shift(day, 1)) {
        const { from, to } = periodOf(c, payDateFor(c, day));
        assert.ok(from <= day && day <= to, `${payDay}/${closeDay} ${day}: ${from}~${to}`);
      }
    }
  }
});

test('카드사 표에서 확인한 마감일', () => {
  assert.deepEqual([1, 5, 12, 15, 25].map((d) => usualCloseDay('hyundai', d)), [19, 23, 31, 3, 13]);
  assert.deepEqual([1, 5, 15].map((d) => usualCloseDay('hana', d)), [18, 22, 2]);
});

// ---------- 장부 ----------

const T = '2026-12-24';
const card: Card = { id: 'hyundai', name: '현대카드', payDay: 25, closeDay: 13, ruleIds: [], since: '2026-11-01', expected: 300_000, start: T };
const buy = (id: string, at: string, amount: number, more: Partial<Purchase> = {}): Purchase =>
  ({ id, cardId: 'hyundai', at: `${at}T12:00`, merchant: id, amount, months: 1, ...more });
const ledger = (purchases: Purchase[] = []): Ledger => ({
  ...L.emptyLedger(T),
  anchor: { date: T, balance: 1_000_000, settled: [] },
  book: { key: 'k', cards: [card], purchases, notices: [] },
});
const billOn = (l: Ledger, day: string, now = T) => L.computeDays(l, day, day, now).get(day)!.entries.find((e) => e.memo === '현대카드')?.amount;

test('마감 전에는 예상과 쓴 금액 중 큰 쪽, 마감 뒤에는 쓴 금액', () => {
  const l = ledger([buy('a', '2026-12-15', 40_000), buy('b', '2026-12-20', 60_000)]);
  assert.equal(billOn(l, '2027-01-25'), 300_000);
  assert.equal(billOn(l, '2027-01-25', '2027-01-13'), 300_000, '마감일 당일은 아직 쓸 수 있다');
  assert.equal(billOn(l, '2027-01-25', '2027-01-14'), 100_000);
  assert.equal(billOn(ledger([buy('a', '2026-12-15', 450_000)]), '2027-01-25'), 450_000);
  assert.equal(billOn(l, '2027-02-25'), 300_000);
  assert.equal(L.balanceOn(l, '2027-01-25', '2027-01-14'), 1_000_000 - 300_000 - 100_000);
});

test('기간 중간에 등록한 카드나 기록이 없는 달은 예상 금액을 쓴다', () => {
  const late = ledger([buy('a', '2026-12-20', 40_000)]);
  late.book!.cards = [{ ...card, since: '2026-12-20' }];
  assert.equal(billOn(late, '2027-01-25', '2027-01-20'), 300_000);
  assert.equal(billOn(ledger(), '2027-01-25', '2027-01-20'), 300_000);
});

test('할부는 달마다 나뉘고 합이 맞는다', () => {
  assert.deepEqual(shares({ amount: 100_000, months: 3 }), [33_334, 33_333, 33_333]);
  const totals = billTotals(ledger([buy('tv', '2026-12-20', 1_200_000, { months: 3 })]).book);
  assert.deepEqual([...totals], [['hyundai|2027-01', 400_000], ['hyundai|2027-02', 400_000], ['hyundai|2027-03', 400_000]]);
  assert.equal(billFor(card, '2027-02-25', 300_000, totals, T).amount, 400_000);
});

test('카드값을 손으로 고치면 그 금액이 이긴다', () => {
  let l = ledger([buy('a', '2026-12-15', 500_000)]);
  const e = L.computeDays(l, '2027-01-25', '2027-01-25', T).get('2027-01-25')!.entries[0];
  assert.equal(e.amount, 500_000);
  l = L.editEntry(l, e, { ...e, amount: 512_340 });
  assert.equal(billOn(l, '2027-01-25', '2027-01-20'), 512_340);
});

const row = (id: string, message: string, received = '2026-12-24T03:00:00Z', fx: number | null = null): C.InboxRow =>
  ({ id, card: 'hyundai', message: clean(message), fx, received_at: received });
const APPROVE = '쿠팡\n13,500원 · 일반승인\n홍길동 님, 현대 네이버 승인 일시불, 12/24 1:31\n누적480,127원';
const CANCEL = '쿠팡\n13,500원 · 일반취소\n홍길동 님, 현대 네이버 승인취소 일시불, 12/24 1:35\n누적466,627원';
const sum = (l: Ledger) => l.book!.purchases.filter((p) => !p.canceled).reduce((s, p) => s + p.amount, 0);

test('취소는 순서가 바뀌어 와도, 두 번 와도 한 건만 지운다', () => {
  for (const rows of [[row('1', APPROVE), row('2', CANCEL)], [row('2', CANCEL), row('1', APPROVE)]]) {
    const l = C.receive(ledger(), rows);
    assert.deepEqual([l.book!.purchases.length, sum(l)], [1, 0]);
    assert.equal(C.receive(l, rows), l, '다시 받아도 그대로');
    assert.equal(C.receive(l, rows.map((r) => ({ ...r, id: r.id + 'x' }))), l, '같은 알림이 새 번호로 와도 그대로');
  }
  const other = C.receive(ledger(), [row('0', APPROVE.replace('쿠팡', '서점').replace('1:31', '1:20')), row('1', APPROVE), row('2', CANCEL)]);
  assert.deepEqual(other.book!.purchases.map((p) => [p.merchant, !!p.canceled]), [['서점', false], ['쿠팡', true]]);
});

test('같은 가게에서 같은 금액을 두 번 써도 둘 다 남고, 부분취소는 금액만 줄인다', () => {
  const twice = C.receive(ledger(), [row('1', APPROVE), row('2', APPROVE.replace('1:31', '2:10').replace('480,127', '493,627'))]);
  assert.equal(sum(twice), 27_000);
  const part = C.receive(ledger(), [row('1', APPROVE), row('2', CANCEL.replace('13,500', '3,500').replace('일반취소', '부분취소').replace('승인취소', '부분취소'))]);
  assert.equal(sum(part), 10_000);
});

test('해외 결제는 어림값, 읽지 못한 알림은 남기고, 거절은 넣지 않는다', () => {
  const l = C.receive(ledger(), [
    row('1', '[해외.승인(1234)]12/21 18:00\nUSD22\nANTHROPIC*', undefined, 1450.5),
    row('2', '현대카드 이용 안내 결제 30만원'),
    row('3', '현대카드 승인거절 30,000원 12/20 17:13 편의점'),
  ]);
  assert.deepEqual(l.book!.purchases.map((p) => [p.amount, p.foreign]), [[31_911, 'USD 22']]);
  assert.deepEqual(l.book!.notices.map((n) => n.text), ['현대카드 이용 안내 결제 30만원']);
});

// 카드가 반복 내역에 이어져 있던 2.4.0까지의 모습
const oldStyle = (): Ledger => ({
  ...ledger(),
  rules: [{ id: 'r', type: 'expense', amount: 300_000, memo: '현대카드값', startDate: '2026-06-25', frequency: 'monthly' }],
  book: { key: 'k', cards: [{ id: 'hyundai', name: '현대카드', payDay: 25, closeDay: 13, ruleIds: ['r'], since: '2026-11-01' }], purchases: [], notices: [] },
});
const entries = (l: Ledger, from: string, to: string) => [...L.computeDays(l, from, to, T).values()].flatMap((d) => d.entries).map((e) => [e.date, e.amount]);

test('예전 반복 카드값은 카드로 옮겨지고 지난 기록과 잔고가 그대로다', () => {
  const old = oldStyle();
  old.anchor = { ...old.anchor, date: '2026-12-25', settled: ['dynamic-r-2026-12-25'] };
  const l = L.adoptCards(old);
  assert.deepEqual([l.rules[0].endDate, l.book!.cards[0].expected, l.anchor.settled], ['2026-12-24', 300_000, ['dynamic-card-hyundai-2026-12-25']]);
  assert.deepEqual(entries(l, '2026-10-01', '2027-02-28').map((e) => e[0]), ['2026-10-25', '2026-11-25', '2026-12-25', '2027-01-25', '2027-02-25']);
  assert.equal(L.balanceOn(l, '2027-01-31', T), 700_000);
  assert.equal(L.adoptCards(l), l);
  assert.ok(L.same(decodeRow(encodeRow('u', l, T), T), l));
});

test('사용자가 반복 카드값을 먼저 지웠어도 쓴 돈은 달력에 나온다', () => {
  const old = oldStyle();
  old.rules = [];
  old.book!.purchases = [buy('a', '2026-12-15', 40_000)];
  assert.deepEqual(entries(L.adoptCards(old), T, '2027-02-28'), [['2027-01-25', 40_000]]);
});

test('카드 저장: 반복 카드값을 넘겨받고, 결제일을 바꾸면 달력도 옮겨진다', () => {
  const blank = { ...oldStyle(), book: undefined };
  const linked = C.saveCard(blank, { ...card, start: undefined }, 'r', T);
  assert.deepEqual(entries(linked, T, '2027-01-31'), [['2026-12-25', 300_000], ['2027-01-25', 300_000]]);
  const moved = C.saveCard(linked, { ...linked.book!.cards[0], payDay: 15, closeDay: 3 }, null, T);
  assert.deepEqual(entries(moved, T, '2027-02-28').map((e) => e[0]), ['2027-01-15', '2027-02-15']);
  assert.equal(C.outlook(moved, moved.book!.cards[0], T).date, '2027-01-15');
  const other = C.saveCard(L.editEntry(blank, L.computeDays(blank, '2027-01-25', '2027-01-25', T).get('2027-01-25')!.entries[0], { type: 'expense', amount: 1, memo: '', date: '2027-01-25' }), { ...card, payDay: 15, closeDay: 3 }, 'r', T);
  assert.deepEqual(entries(other, '2027-01-01', '2027-01-31'), [['2027-01-15', 300_000]]);
});

test('카드 설정을 바꾸거나 지워도 지난 카드값은 남는다', () => {
  const l = ledger();
  l.anchor = { ...l.anchor, date: '2027-02-01' };
  const now = '2027-02-10';
  for (const next of [C.saveCard(l, { ...card, expected: 1 }, null, now), C.removeCard(l, card.id, now)]) {
    assert.deepEqual(entries(next, '2026-12-01', '2027-02-10'), [['2026-12-25', 300_000], ['2027-01-25', 300_000]]);
  }
  assert.deepEqual(entries(C.removeCard(l, card.id, now), now, '2027-04-30'), []);
});

test('쓴 금액을 고치면 그 금액이 되고, 이후 결제는 계속 더해진다', () => {
  const pay = '2027-01-25';
  const at = `${T}T18:00`;
  let l = C.fixSpent(ledger([buy('a', '2026-12-15', 400_000)]), card, pay, 520_000, at);
  assert.equal(billOn(l, pay), 520_000);
  l = C.savePurchase(l, buy('b', '2026-12-26', 30_000));
  assert.equal(billOn(l, pay), 550_000);
  l = C.fixSpent(l, card, pay, 100_000, '2026-12-27T10:00');
  assert.deepEqual([C.fixFor(l, card, pay)!.amount, l.book!.purchases.length], [-330_000, 3], '다시 고쳐도 고친 줄은 하나');
  assert.equal(billOn(l, pay, '2027-01-20'), 100_000, '마감 뒤에는 예상보다 작아도 그대로');
  assert.equal(billOn(l, '2027-02-25'), 300_000, '다음 달은 그대로');
  assert.equal(billOn(C.fixSpent(l, card, pay, null, at), pay), 430_000);
});

test('이미 마감된 카드값도 고칠 수 있고, 달력에서 따로 고친 것보다 나중 것이 이긴다', () => {
  const day = '2026-12-25';
  const base = ledger([buy('tv', '2026-11-20', 300_000, { months: 3 })]);
  const l = C.fixSpent(base, card, day, 180_000, `${T}T18:00`);
  assert.deepEqual([billOn(l, day), billOn(l, '2027-01-25', '2027-01-20')], [180_000, 100_000]);
  const e = L.computeDays(base, day, day, T).get(day)!.entries[0];
  const edited = L.editEntry(base, e, { ...e, amount: 7 });
  assert.deepEqual(entries(C.fixSpent(edited, card, day, 180_000, `${T}T18:00`), day, day), [[day, 180_000]]);
  assert.deepEqual(entries(C.fixSpent(base, card, day, 0, `${T}T18:00`), day, day), []);
});

test('고친 금액은 취소 알림의 짝이 되지 않는다', () => {
  const l = C.receive(C.fixSpent(ledger(), card, '2027-01-25', 13_500, `${T}T10:00`), [row('1', CANCEL)]);
  assert.equal(C.fixFor(l, card, '2027-01-25')!.canceled, undefined);
});

test('카드 내용도 클라우드를 오가고 기기 간에 합쳐진다', () => {
  const base = ledger([buy('a', '2026-12-15', 1000)]);
  const cloudRow = encodeRow('u', base, T);
  assert.doesNotMatch(cloudRow.cards_enc!, /현대카드/);
  assert.ok(L.same(decodeRow(cloudRow, T), base));
  assert.equal(decodeRow({ ...cloudRow, cards_enc: undefined }, T).book, undefined);
  const phone = C.savePurchase(base, buy('b', '2026-12-16', 2000));
  const pc = C.savePurchase(base, { ...base.book!.purchases[0], amount: 1500 });
  assert.deepEqual(L.merge(base, phone, pc).book!.purchases.map((p) => p.amount).sort(), [1500, 2000]);
  assert.ok(L.same(L.merge(base, { ...base, book: undefined }, base), { ...base, book: undefined }));
});
