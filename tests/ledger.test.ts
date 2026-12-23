import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Entry, Ledger } from '../src/types';
import { decodeRow, encodeRow, type CloudRow } from '../src/lib/cloudRow';
import * as L from '../src/lib/ledger';
import { exportText, importText } from '../src/lib/storage';
import { syncOnce, type Local, type Remote } from '../src/lib/sync';

const T = '2026-12-22';
const rule = (id: string, amount: number, startDate: string, type: 'income' | 'expense' = 'expense') =>
  ({ id, type, amount, memo: id, startDate, frequency: 'monthly' as const });
const base = (): Ledger => ({
  ...L.emptyLedger(T),
  anchor: { date: T, balance: 640_000, settled: [] },
  rules: [rule('sal', 3_200_000, '2026-06-25', 'income'), rule('card', 1_450_000, '2026-06-14')],
});
const entry = (l: Ledger, day: string, memo: string): Entry =>
  L.computeDays(l, day, day).get(day)!.entries.find((e) => e.memo === memo)!;
const bal = L.balanceOn;

test('맞춘 잔고가 오늘 잔고이고 과거 반복 내역은 영향을 주지 않는다', () => {
  assert.equal(bal(base(), T), 640_000);
  assert.equal(bal(base(), '2026-12-25'), 3_840_000);
  assert.equal(bal(base(), '2027-01-14'), 2_390_000);
  assert.equal(bal(base(), '2026-12-21'), null);
});

test('보는 범위가 달라도 잔고는 같다', () => {
  const l = base();
  for (const from of ['2026-01-01', T, '2027-01-14']) {
    assert.equal(L.computeDays(l, from, '2027-01-14').get('2027-01-14')!.balance, 2_390_000);
  }
});

test('카드값을 이번만 고치면 그 달만 바뀐다', () => {
  const l = base();
  const e = entry(l, '2027-01-14', 'card');
  const n = L.editEntry(l, e, { ...e, amount: 1_600_000 });
  assert.equal(bal(n, '2027-01-14'), 2_240_000);
  assert.equal(entry(n, '2027-02-14', 'card').amount, 1_450_000);
  const again = L.editEntry(n, entry(n, '2027-01-14', 'card'), { ...e, amount: 1_500_000 });
  assert.equal(bal(again, '2027-01-14'), 2_340_000);
});

test('이후 모두 고쳐도 지난 달과 따로 고친 달은 그대로다', () => {
  let l = base();
  const mar = entry(l, '2027-03-14', 'card');
  l = L.editEntry(l, mar, { ...mar, amount: 999 });
  l = L.changeRule(l, 'card', '2027-02-14', { ...rule('card', 500, '2027-02-14') });
  assert.deepEqual(['2027-01', '2027-02', '2027-03', '2027-04'].map((m) => entry(l, `${m}-14`, 'card').amount), [1_450_000, 500, 999, 500]);
});

test('날짜를 바꾸면 두 번 계산되지 않는다', () => {
  let l = base();
  const mar = entry(l, '2027-03-14', 'card');
  l = L.editEntry(l, mar, { ...mar, amount: 999 });
  l = L.changeRule(l, 'card', '2027-02-14', { ...rule('card', 500, '2027-02-20') });
  const march = [...L.computeDays(l, '2027-03-01', '2027-03-31').values()].flatMap((d) => d.entries).filter((e) => e.memo === 'card');
  assert.deepEqual(march.map((e) => [e.date, e.amount]), [['2027-03-20', 500]]);
});

test('31일 규칙은 2월부터 바꾸거나 정리해도 31일을 유지한다', () => {
  const l = { ...base(), rules: [rule('rent', 700, '2026-10-31')] };
  const dates = (x: Ledger) =>
    [...L.computeDays(x, '2027-01-01', '2027-04-30').values()].flatMap((d) => d.entries).map((e) => `${e.date}:${e.amount}`);
  assert.deepEqual(dates(L.changeRule(l, 'rent', '2027-02-28', rule('rent', 800, '2027-02-28'))),
    ['2027-01-31:700', '2027-02-28:800', '2027-03-31:800', '2027-04-30:800']);
  assert.deepEqual(dates({ ...l, anchor: { ...l.anchor, clearedThrough: '2027-01-31' } }), ['2027-02-28:700', '2027-03-31:700', '2027-04-30:700']);
});

test('지난 내역 정리: 기록은 모두 남고 잔고에는 영향을 주지 않는다', () => {
  let l = L.addTransaction(base(), { type: 'expense', amount: 100, memo: '오늘', date: T });
  l = L.addTransaction(l, { type: 'expense', amount: 50, memo: '지난달', date: '2026-11-03' });
  l = L.addTransaction(l, { type: 'expense', amount: 200, memo: '내일', date: '2026-12-23' });
  const jan = entry(l, '2027-01-14', 'card');
  l = L.editEntry(l, jan, { ...jan, amount: 1_000_000 });
  const n = L.tidy(l, T, 500_000, [entry(l, T, '오늘').id]);
  assert.equal(bal(n, T), 500_000);
  assert.equal(bal(n, '2026-12-23'), 499_800);
  assert.equal(bal(n, '2027-01-14'), 2_699_800);
  const past = (x: Ledger) => [...L.computeDays(x, '2026-06-01', T).values()].flatMap((d) => d.entries).map((e) => [e.date, e.memo, e.amount]);
  assert.deepEqual(past(n), past(l));
  assert.ok(entry(n, '2026-11-14', 'card') && entry(n, '2026-11-03', '지난달'));
  assert.equal(entry(l, '2026-11-14', 'card').tidied, false);
  assert.ok(entry(n, '2026-11-14', 'card').tidied && entry(n, T, '오늘').tidied && !entry(n, '2026-12-23', '내일').tidied);
  assert.ok(entry(decodeRow(encodeRow('u1', n, T), T), '2026-11-14', 'card').tidied);
  // 정리한 뒤 반복 내역을 고치거나 지워도 예전 기록은 그대로다
  assert.deepEqual(past(L.changeRule(n, 'card', '2027-01-14', rule('card', 1, '2027-01-14'))).sort(), past(n).sort());
  assert.deepEqual(past(L.endRule(n, 'card', '2027-01-14')), past(n));
});

test('잔고를 맞춘 뒤 오늘 추가한 지출은 빠지고, 이미 반영된 것은 다시 빠지지 않는다', () => {
  let l = L.addTransaction(base(), { type: 'expense', amount: 100, memo: 'a', date: T });
  l = L.tidy(l, T, 1000, [entry(l, T, 'a').id]);
  assert.equal(bal(l, T), 1000);
  l = L.addTransaction(l, { type: 'expense', amount: 300, memo: 'b', date: T });
  assert.equal(bal(l, T), 700);
});

test('끄기, 삭제, 이후 모두 삭제', () => {
  const l = base();
  const off = L.toggleEntry(l, entry(l, '2027-01-14', 'card'));
  assert.equal(bal(off, '2027-01-14'), 3_840_000);
  assert.equal(bal(L.toggleEntry(off, entry(off, '2027-01-14', 'card')), '2027-01-14'), 2_390_000);
  assert.equal(bal(L.deleteEntry(l, entry(l, '2027-01-14', 'card')), '2027-02-14'), 5_590_000 );
  const ended = L.endRule(l, 'card', '2027-02-14');
  assert.ok(entry(ended, '2027-01-14', 'card'));
  assert.equal(entry(ended, '2027-02-14', 'card'), undefined);
});

test('예전 데이터는 보이던 잔고 그대로 옮겨진다', () => {
  // 예전 앱에서 재현한 값: 기초 100만, 오늘 -121.9만, 25일 198.1만
  const rules = [rule('sal', 3_200_000, '2026-12-25', 'income'), rule('rent', 700_000, '2026-12-01'), rule('card', 1_450_000, '2026-12-14'), rule('tel', 69_000, '2026-12-20')];
  const l = L.fromLegacy(1_000_000, { transactions: [], rules, exceptions: [] }, T);
  assert.equal(bal(l, T), -1_219_000);
  assert.equal(bal(l, '2026-12-25'), 1_981_000);
});

test('클라우드 왕복, 예전 앱에서 기초 자산을 바꾼 경우', () => {
  const l = L.addTransaction(base(), { type: 'expense', amount: 5, memo: '', date: '2026-12-24' });
  const row = encodeRow('u1', l, T);
  assert.ok(L.same(decodeRow(row, T), l));
  const other = encodeRow('u1', L.tidy(l, T, 0, []), T);
  assert.equal(bal(decodeRow({ ...row, initial_balance_enc: other.initial_balance_enc }, T), T), 0);
  assert.throws(() => decodeRow({ ...row, user_id: 'u2' }, T));
});

test('내보내기/가져오기', () => {
  assert.ok(L.same(importText(exportText(base()), T), base()));
  assert.throws(() => importText('엉뚱한 글', T));
});

// ---------- 동기화 ----------
function cloud() {
  let row: CloudRow | null = null, n = 0;
  const bump = (r: CloudRow) => (row = { ...r, updated_at: `v${++n}` });
  const api: Remote = {
    fetch: async () => row,
    insert: async (r) => (row ? null : bump(r)),
    update: async (r, v) => (row?.updated_at === v ? bump(r) : null),
  };
  return { api, read: () => decodeRow(row!, T), raw: () => row };
}
function device(start: Ledger, trust = false) {
  let l = start, b: Ledger | null = null;
  const backups: Ledger[] = [];
  const local: Local = { get: () => l, set: (x) => (l = x), getBase: () => b, setBase: (x) => (b = x), trustCloud: () => trust, backup: (x) => backups.push(x) };
  return { local, backups, add: (memo: string) => (l = L.addTransaction(l, { type: 'expense', amount: 1, memo, date: '2026-12-28' })), edit: (f: (x: Ledger) => Ledger) => (l = f(l)), memos: () => l.transactions.map((t) => t.memo).sort() };
}
const go = (c: ReturnType<typeof cloud>, d: ReturnType<typeof device>) => syncOnce('u1', T, c.api, d.local);

test('PC와 폰에서 각각 추가해도 둘 다 남고, 삭제도 전파된다', async () => {
  const c = cloud(), pc = device(base()), phone = device(L.emptyLedger(T));
  await go(c, pc); await go(c, phone);
  pc.add('PC'); phone.add('폰');
  await go(c, pc); await go(c, phone); await go(c, pc);
  assert.deepEqual(pc.memos(), ['PC', '폰']);
  assert.deepEqual(phone.memos(), ['PC', '폰']);
  pc.edit((l) => ({ ...l, transactions: l.transactions.filter((t) => t.memo !== '폰') }));
  await go(c, pc); await go(c, phone);
  assert.deepEqual(phone.memos(), ['PC']);
});

test('받는 사이 다른 기기가 저장하면 다시 합친다', async () => {
  const c = cloud(), a = device(base()), b = device(L.emptyLedger(T));
  await go(c, a); await go(c, b);
  a.add('A'); b.add('B');
  let raced = false;
  const slow: Remote = { ...c.api, fetch: async () => { const r = await c.api.fetch(); if (!raced) { raced = true; await go(c, b); } return r; } };
  await syncOnce('u1', T, slow, a.local);
  assert.deepEqual(c.read().transactions.map((t) => t.memo).sort(), ['A', 'B']);
});

test('처음 연결할 때 양쪽에 데이터가 있으면 묻고, 예전에 동기화하던 기기는 백업 후 클라우드를 따른다', async () => {
  const c = cloud(); await go(c, device(base()));
  const fresh = device(L.addTransaction(base(), { type: 'expense', amount: 1, memo: 'x', date: T }));
  assert.equal((await go(c, fresh)).kind, 'conflict');
  const old = device(fresh.local.get(), true);
  assert.equal((await go(c, old)).kind, 'ok');
  assert.equal(old.backups.length, 1);
  assert.ok(L.same(old.local.get(), c.read()));
});

test('보기만 해서는 클라우드에 쓰지 않는다', async () => {
  const c = cloud(); await go(c, device(base()));
  const before = c.raw();
  const d = device(L.emptyLedger(T)); await go(c, d); await go(c, d);
  assert.equal(c.raw(), before);
});

test('잔고만 고치면 내역은 정리되지 않고 앞으로의 잔고만 바뀐다', () => {
  const add = (date: string, memo: string) => ({ id: memo, date, type: 'expense' as const, amount: 10_000, memo, isActive: true });
  const l = { ...base(), transactions: [add('2026-12-21', '어제'), add(T, '나간 것'), add(T, '아직')] };
  const n = L.setBalance(l, T, 500_000, ['나간 것']);
  assert.equal(bal(n, T), 490_000);
  assert.equal(bal(n, '2026-12-25'), 3_690_000);
  for (const [day, memo] of [['2026-12-21', '어제'], [T, '나간 것'], [T, '아직']]) assert.equal(entry(n, day, memo).tidied, false);
  assert.deepEqual([n.transactions, n.rules], [l.transactions, l.rules]);
  // 전에 정리해 둔 기록은 정리된 채로 남는다
  const later = L.setBalance(L.tidy(l, T, 0, []), '2026-12-23', 7, []);
  assert.equal(entry(later, '2026-12-21', '어제').tidied, true);
});
