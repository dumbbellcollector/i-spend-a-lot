import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean, looksLikeTransfer } from '../api/card';
import type { Ledger } from '../src/types';
import * as B from '../src/lib/bank';
import type { InboxRow } from '../src/lib/cards';
import { decodeRow, encodeRow } from '../src/lib/cloudRow';
import * as L from '../src/lib/ledger';

// 이름, 계좌번호, 금액은 모두 지어낸 것이다. 받은 시각은 한국 시간으로 본다
process.env.TZ = 'Asia/Seoul';
const T = '2026-12-24';
const kb = (type: string, amount: string, who: string, kind: string, when = '12/24 14:49') =>
  `${type} ${amount}원\n홍*동님 ${when} 123456-**-***789 ${who} ${kind}${type} ${amount} 잔액0`;
const toss = (type: string, amount: string, who = '****') =>
  `${amount}원 ${type}\n${type === '입금' ? `${who} → 내 토스뱅크 통장` : `내 토스뱅크 통장 → ${who}`}`;
let n = 0;
const row = (card: string, text: string, at = '2026-12-24T14:50:00+09:00'): InboxRow => ({ id: `row${++n}`, card, message: clean(text), fx: null, received_at: at });
const ledger = (more: Partial<Ledger> = {}): Ledger => ({
  ...L.emptyLedger(T),
  anchor: { date: T, balance: 1_000_000, settled: [], at: `${T}T09:00` },
  rules: [
    { id: 'pay', type: 'income', amount: 3_000_000, memo: '월급', startDate: '2026-06-25', frequency: 'monthly' },
    { id: 'rent', type: 'expense', amount: 650_000, memo: '월세', startDate: '2026-06-26', frequency: 'monthly' },
    { id: 'hd', type: 'expense', amount: 300_000, memo: '현대카드', startDate: '2026-06-25', frequency: 'monthly' },
  ],
  book: {
    key: 'k', purchases: [], notices: [], banks: [{ id: 'bank-kb' }, { id: 'bank-toss' }],
    cards: [{ id: 'hyundai', name: '현대카드', payDay: 25, closeDay: 13, ruleIds: ['hd'], since: T }],
  },
  ...more,
});
const put = (l: Ledger, ...rows: InboxRow[]) => B.receiveBank(l, rows, T);
const bal = (l: Ledger, day: string) => L.balanceOn(l, day, T);
const END = '2026-12-31'; // 1,000,000 + 3,000,000 - 650,000 - 300,000 = 3,050,000

test('은행 알림에서 입출금과 상대를 읽고 이름과 계좌번호는 지운다', () => {
  const read = (s: string) => { const t = B.readTransfer(clean(s), `${T}T22:21`); return t && [t.type, t.amount, t.memo, t.at]; };
  assert.deepEqual(read(kb('입금', '1', '홍길동', '전자금융', '12/24 22:20')), ['income', 1, '내 계좌', `${T}T22:20`]);
  assert.deepEqual(read(kb('출금', '200,000', '토뱅홍길동', '오픈뱅킹')), ['expense', 200_000, '토뱅 내 계좌', `${T}T14:49`]);
  assert.deepEqual(read(kb('출금', '12,000', '동네 마트', '체크카드')), ['expense', 12_000, '동네 마트', `${T}T14:49`]);
  assert.deepEqual(read(toss('입금', '1')), ['income', 1, '', `${T}T22:21`]);
  assert.deepEqual(read(toss('출금', '35,000', '김철수')), ['expense', 35_000, '김철수', `${T}T22:21`]);
  assert.doesNotMatch(clean(kb('출금', '200,000', '토뱅홍길동', '오픈뱅킹')), /홍|길동|123456|789/);
  for (const s of ['출금 예정 30,000원', '1,000원 입금\n**** → 내 국민은행 통장', '자동이체 출금 실패 30,000원']) assert.equal(read(s), null, s);
});

test('서버는 광고와 인증번호를 저장하지 않는다', () => {
  assert.ok(looksLikeTransfer('1원 입금\n**** → 내 토스뱅크 통장'));
  for (const s of ['지금 입금하면 1만원 드려요', '(광고) 입금 이벤트 5,000원', '인증번호 1234 출금', '걷고 10원 받기']) assert.ok(!looksLikeTransfer(s), s);
});

test('받으면 그날 바로 잔고에 반영되고, 두 번 받아도 한 번만 들어간다', () => {
  const r = row('bank-kb', kb('출금', '12,000', '동네마트', '체크카드'));
  const l = put(ledger(), r);
  assert.equal(bal(l, T), 988_000);
  assert.equal(put(l, r), l);
  assert.equal(put(l, { ...r, id: 'again' }), l);
  const gone = L.deleteEntry(l, L.computeDays(l, T, T, T).get(T)!.entries[0]);
  assert.equal(put(gone, r), gone, '지운 내역은 되살아나지 않는다');
});

test('잔고를 맞추기 전에 오간 돈은 기록만 하고 다시 빼지 않는다', () => {
  const l = put(ledger({ anchor: { date: T, balance: 1_000_000, settled: [], at: `${T}T15:00` } }), row('bank-kb', kb('출금', '12,000', '동네마트', '체크카드')));
  assert.equal(bal(l, T), 1_000_000);
  assert.equal(l.transactions.length, 1);
  const yesterday = put(ledger(), row('bank-kb', kb('출금', '12,000', '동네마트', '체크카드', '12/23 23:59')));
  assert.equal(bal(yesterday, T), 1_000_000);
});

test('예정된 월급과 카드값은 실제 금액으로 바뀌고 두 번 계산되지 않는다', () => {
  let l = put(ledger(), row('bank-kb', kb('입금', '3,120,000', '급여', '타행'), '2026-12-24T09:30:00+09:00'));
  assert.equal(bal(l, END), 3_170_000);
  assert.deepEqual([l.transactions[0].memo, l.transactions[0].date], ['월급', T]);
  l = put(l, row('bank-kb', kb('출금', '512,340', '현대카드', '자동', '12/28 10:00'), '2026-12-28T10:01:00+09:00'));
  assert.equal(bal(l, END), 1_000_000 + 3_120_000 - 650_000 - 512_340);
  assert.equal(bal(l, '2027-01-25')! - bal(l, '2027-01-24')!, 3_000_000 - 300_000, '다음 달 예정은 그대로');
});

test('이름이 다르고 금액만 같으면 물어보고, 답에 따라 합치거나 남긴다', () => {
  const l = put(ledger(), row('bank-toss', toss('출금', '650,000', '김철수')));
  assert.equal(bal(l, END), 2_400_000);
  const [q] = B.questions(l, T);
  assert.equal(q.plan.memo, '월세');
  const yes = B.answer(l, q.item.id, true, T);
  assert.deepEqual([bal(yes, END), B.questions(yes, T).length], [3_050_000, 0]);
  const no = B.answer(l, q.item.id, false, T);
  assert.deepEqual([bal(no, END), B.questions(no, T).length], [2_400_000, 0]);
});

test('비슷한 이름의 가게를 카드값으로 착각하지 않는다', () => {
  const l = put(ledger(), row('bank-kb', kb('출금', '12,000', '현대마트', '체크카드')));
  assert.equal(B.questions(l, T).length, 0);
  assert.equal(bal(l, END), 3_038_000);
});

test('연결한 통장끼리 옮긴 돈은 순서와 상관없이 잔고를 바꾸지 않는다', () => {
  const out = row('bank-kb', kb('출금', '200,000', '토뱅홍길동', '오픈뱅킹'));
  const into = row('bank-toss', toss('입금', '200,000'));
  for (const rows of [[out, into], [into, out]]) {
    let l = ledger();
    for (const r of rows) l = put(l, r);
    assert.equal(bal(l, T), 1_000_000);
    assert.deepEqual(l.transactions.map((t) => [t.isActive, t.memo]), Array(2).fill([false, '내 통장끼리 이체']));
  }
});

test('연결하지 않은 은행은 무시하고, 읽지 못한 알림은 남긴다', () => {
  const l = ledger();
  assert.equal(put(l, row('bank-nh', kb('출금', '1,000', '가게', ''))), l);
  assert.equal(B.bankNotices(put(l, row('bank-kb', '출금 예정 30,000원'))).length, 1);
});

test('은행 내용도 클라우드를 오가고 기기 간에 합쳐진다', () => {
  const base = ledger();
  const a = put(base, row('bank-kb', kb('출금', '12,000', '동네마트', '체크카드')));
  const b = put(base, row('bank-toss', toss('입금', '5,000')));
  assert.ok(L.same(decodeRow(encodeRow('u', a, T), T), a));
  assert.equal(bal(L.merge(base, a, b), T), 993_000);
  assert.equal(L.merge(base, a, b).book!.bankLog!.length, 2);
});
