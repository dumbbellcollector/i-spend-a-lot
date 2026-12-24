import { useEffect, useState, type ReactNode } from 'react';
import { format, parseISO } from 'date-fns';
import type { Card, Ledger, Notice, Purchase } from '../types';
import { billFor, billTotals, nextPayDate, payDateFor, periodOf, shares, usualCloseDay } from '../lib/billing';
import * as C from '../lib/cards';
import { minuteNow, newId } from '../lib/ledger';
import { shortDate, useText } from '../lib/text';
import type { Cloud } from '../lib/useCloud';
import { AmountInput, Button, inputClass, Segmented, Sheet } from './ui';

export type CardPanel =
  | { kind: 'card'; card?: Card }
  | { kind: 'buy'; purchase?: Purchase; notice?: Notice }
  | { kind: 'spent'; card: Card; date: string }
  | { kind: 'guide'; cardId: string };

const DAYS = Array.from({ length: 28 }, (_, i) => i + 1);
const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block text-sm text-sub">{label}<span className="mt-1 block">{children}</span></label>
);

export function CardSheet({ card, ledger, today, onClose, onSave, onGuide, onSpent }: {
  card?: Card; ledger: Ledger; today: string; onClose: () => void; onSave: (next: Ledger, message: string, cardId?: string) => void; onGuide: (cardId: string) => void; onSpent: (date: string) => void;
}) {
  const { won } = useText();
  const cards = ledger.book?.cards ?? [];
  const rules = ledger.rules.filter((r) => r.type === 'expense' && r.frequency === 'monthly' && !(r.endDate && r.endDate < today));
  const guess = (issuer: string) => {
    const hint = C.ISSUERS.find((i) => i.id === issuer)?.hint;
    return hint ? rules.find((r) => r.memo.includes(hint)) : undefined;
  };
  const dayOf = (id: string | null) => {
    const rule = rules.find((r) => r.id === id);
    return rule && Math.min(28, parseISO(rule.startDate).getDate());
  };
  const first = C.ISSUERS.find((i) => !cards.some((c) => c.id === i.id))?.id ?? 'other';
  const linked = card ? undefined : guess(first);
  const bills = card && C.outlook(ledger, card, today);

  const [issuer, setIssuer] = useState(card ? card.id.replace(/-\d+$/, '') : first);
  const [name, setName] = useState(card?.name ?? '');
  const [ruleId, setRuleId] = useState<string | null>(linked?.id ?? null);
  const [payDay, setPayDay] = useState(card?.payDay ?? dayOf(linked?.id ?? null) ?? 25);
  const [closeDay, setCloseDay] = useState(card?.closeDay ?? usualCloseDay(issuer, payDay));
  const [expected, setExpected] = useState<number | null>(card ? card.expected || null : linked?.amount ?? null);

  const changePay = (day: number, by = issuer) => { setPayDay(day); setCloseDay(usualCloseDay(by, day)); };
  const changeRule = (id: string | null) => {
    setRuleId(id);
    const rule = rules.find((r) => r.id === id);
    if (!rule) return;
    setExpected(rule.amount);
    changePay(dayOf(id)!);
  };
  const changeIssuer = (id: string) => {
    setIssuer(id);
    const rule = guess(id);
    setRuleId(rule?.id ?? null);
    setExpected(rule?.amount ?? null);
    changePay(dayOf(rule?.id ?? null) ?? payDay, id);
  };

  const title = name.trim() || C.ISSUERS.find((i) => i.id === issuer)?.name || '';
  const pay = nextPayDate({ payDay, closeDay }, today);
  const period = periodOf({ payDay, closeDay }, pay);
  const save = () => {
    let id = card?.id ?? issuer;
    for (let n = 2; !card && cards.some((c) => c.id === id); n++) id = `${issuer}-${n}`;
    const next: Card = { id, name: title, payDay, closeDay, ruleIds: [], since: card?.since ?? today, expected: expected ?? 0 };
    onSave(C.saveCard(ledger, next, ruleId, today), card ? `${title} 수정함` : `${title} 추가함`, card ? undefined : id);
  };

  return (
    <Sheet title={card ? card.name : '카드 추가'} onClose={onClose} footer={<>
      {card && <Button tone="dangerSoft" onClick={() => onSave(C.removeCard(ledger, card.id, today), `${card.name} 삭제함`)}>삭제</Button>}
      <Button tone="primary" className="flex-1" type="submit" form="card-form" disabled={!title}>저장</Button>
    </>}>
      <form id="card-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {card ? (
          <>
            <ul className="divide-y divide-line rounded-2xl bg-fill px-4">
              {[bills!, bills!.later].map((b) => b && (
                <li key={b.date}>
                  <button type="button" onClick={() => onSpent(b.date)} className="flex min-h-15 w-full items-center gap-3 py-2 text-left">
                    <span className="min-w-0 flex-1"><span className="block text-[13px] text-sub">{shortDate(b.date)} 결제 · 지금까지 쓴 금액</span><b className="text-[17px]">{won(b.spent)}</b></span>
                    <span className="shrink-0 text-[15px] font-semibold text-accent">고치기</span>
                  </button>
                </li>
              ))}
            </ul>
            <Button className="w-full" onClick={() => onGuide(card.id)}>알림으로 자동 입력하기</Button>
          </>
        ) : (
          <Field label="카드사">
            <select value={issuer} onChange={(e) => changeIssuer(e.target.value)} className={inputClass}>
              {C.ISSUERS.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              <option value="other">다른 카드</option>
            </select>
          </Field>
        )}
        {(card || issuer === 'other' || cards.some((c) => c.id === issuer)) && (
          <Field label="이름"><input value={name} onChange={(e) => setName(e.target.value)} placeholder={title || '예: 회사 카드'} autoComplete="off" enterKeyHint="done" className={inputClass} /></Field>
        )}
        {!card && rules.length > 0 && <Field label="반복 탭에 넣어 둔 카드값">
          <select value={ruleId ?? ''} onChange={(e) => changeRule(e.target.value || null)} className={inputClass}>
            {rules.map((r) => <option key={r.id} value={r.id}>{r.memo || '지출'} · 매월 {parseISO(r.startDate).getDate()}일 · {won(r.amount)}</option>)}
            <option value="">없음</option>
          </select>
          {ruleId && <span className="mt-1 block text-sm text-sub">반복 탭에서 카드 탭으로 옮겨요. 두 번 계산되지 않아요.</span>}
        </Field>}
        <div className="grid grid-cols-2 gap-3 *:min-w-0">
          <Field label="결제일">
            <select value={payDay} onChange={(e) => changePay(Number(e.target.value))} className={inputClass}>
              {DAYS.map((d) => <option key={d} value={d}>매월 {d}일</option>)}
            </select>
          </Field>
          <Field label="이용 마감일">
            <select value={closeDay} onChange={(e) => setCloseDay(Number(e.target.value))} className={inputClass}>
              {[...DAYS, 29, 30].map((d) => <option key={d} value={d}>{d}일</option>)}
              <option value={31}>말일</option>
            </select>
          </Field>
        </div>
        <p className="rounded-2xl bg-accent-soft px-4 py-3 text-[15px]" aria-live="polite">
          <b>{shortDate(period.from)}부터 {shortDate(period.to)}까지</b> 쓴 돈이 <b>{shortDate(pay)}</b>에 나가요
          <span className="mt-1 block text-sm text-sub">마감일은 어림값이에요. 카드 명세서의 이용 기간과 다르면 고쳐 주세요.</span>
        </p>
        <AmountInput label="한 달 예상 금액" value={expected} onChange={setExpected} />
        <p className="text-sm text-sub">이용 기간이 끝나기 전에는 예상 금액과 쓴 금액 중 큰 쪽이 달력에 들어가요. 끝나면 쓴 금액으로 바뀌어요.</p>
        {card && <p className="text-sm text-sub">카드를 삭제하면 여기 모인 내역과 달력의 앞으로 나갈 카드값이 지워져요.</p>}
      </form>
    </Sheet>
  );
}

export function PurchaseSheet({ purchase, notice, ledger, today, onClose, onSave }: {
  purchase?: Purchase; notice?: Notice; ledger: Ledger; today: string; onClose: () => void; onSave: (next: Ledger, message: string) => void;
}) {
  const { t, won } = useText();
  const cards = ledger.book?.cards ?? [];
  const [cardId, setCardId] = useState(purchase?.cardId ?? notice?.cardId ?? cards[0]?.id ?? '');
  const [amount, setAmount] = useState<number | null>(purchase?.amount || null);
  const [merchant, setMerchant] = useState(purchase?.merchant ?? '');
  const [date, setDate] = useState((purchase ?? notice)?.at.slice(0, 10) ?? today);
  const [months, setMonths] = useState(purchase?.months ?? 1);
  const [canceled, setCanceled] = useState(!!purchase?.canceled);
  const card = cards.find((c) => c.id === cardId);
  const valid = !!amount && !!date && !!card;
  const name = merchant.trim() || t('지출');

  const save = () => {
    if (!valid) return;
    const time = (purchase ?? notice)?.at.slice(11) ?? format(new Date(), 'HH:mm');
    const next: Purchase = {
      ...(purchase ?? { id: newId('buy') }), cardId, amount: amount!, merchant: merchant.trim(), months, at: `${date}T${time}`,
      canceled: canceled ? (purchase?.canceled ?? 'manual') : undefined,
      ...(!canceled && { orphan: undefined }),
    };
    onSave(C.savePurchase(ledger, next, notice?.id), purchase ? `${name} 수정함` : `${name} 추가함`);
  };
  const remove = () => {
    if (purchase) onSave(C.removePurchase(ledger, purchase.id), `${name} 삭제함`);
    else if (notice) onSave(C.removeNotice(ledger, notice.id), '알림 삭제함');
  };
  const first = card && date ? payDateFor(card, date) : null;

  return (
    <Sheet title={purchase ? '카드 내역 수정' : notice ? '읽지 못한 알림' : '카드 내역 추가'} onClose={onClose} footer={<>
      {(purchase || notice) && <Button tone="dangerSoft" onClick={remove}>{t('삭제')}</Button>}
      <Button tone="primary" className="flex-1" type="submit" form="buy-form" disabled={!valid}>{notice ? '결제로 넣기' : t('저장')}</Button>
    </>}>
      <form id="buy-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {notice && <p className="whitespace-pre-wrap rounded-2xl bg-fill px-4 py-3 text-[15px]">{notice.text}</p>}
        <AmountInput label={purchase?.foreign ? `금액 (${purchase.foreign})` : t('금액')} value={amount} onChange={setAmount} autoFocus={!purchase && !notice} />
        {purchase?.foreign && <p className="text-sm text-sub">환율로 계산한 어림값이에요. 청구된 금액을 알면 고쳐 주세요.</p>}
        {first && amount && (
          <p className="rounded-2xl bg-accent-soft px-4 py-3 text-[15px]" aria-live="polite">
            {canceled ? '취소한 결제라서 카드값에 들어가지 않아요'
              : months > 1 ? <><b>{shortDate(first)}</b>부터 {months}개월 동안 월 <b>{won(shares({ amount, months })[1])}</b>씩 나가요<span className="block text-sm text-sub">할부 이자는 들어 있지 않아요</span></>
                : <><b>{shortDate(first)}</b> 카드값에 들어가요</>}
          </p>
        )}
        <Field label="쓴 곳"><input value={merchant} onChange={(e) => setMerchant(e.target.value)} placeholder="예: 동네마트" autoComplete="off" enterKeyHint="done" className={inputClass} /></Field>
        <Field label={t('날짜')}><input type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} /></Field>
        <div className="grid grid-cols-2 gap-3 *:min-w-0">
          <Field label="카드">
            <select value={cardId} onChange={(e) => setCardId(e.target.value)} className={inputClass}>
              {cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="할부">
            <select value={months} onChange={(e) => setMonths(Number(e.target.value))} className={inputClass}>
              <option value={1}>일시불</option>
              {Array.from({ length: 35 }, (_, i) => i + 2).map((m) => <option key={m} value={m}>{m}개월</option>)}
            </select>
          </Field>
        </div>
        {purchase && <Segmented label="상태" value={canceled ? 'off' : 'on'} onChange={(v) => setCanceled(v === 'off')} options={[{ value: 'on', label: '승인' }, { value: 'off', label: '취소됨' }]} />}
      </form>
    </Sheet>
  );
}

/** 알림이 빠졌을 때 지금까지 쓴 금액을 통째로 맞춘다 */
export function SpentSheet({ card, date, ledger, today, onClose, onSave }: {
  card: Card; date: string; ledger: Ledger; today: string; onClose: () => void; onSave: (next: Ledger, message: string) => void;
}) {
  const { won } = useText();
  const now = minuteNow();
  const fix = C.fixFor(ledger, card, date);
  const raw = billFor(card, date, 0, billTotals(C.fixSpent(ledger, card, date, null, now).book), today).spent;
  const [total, setTotal] = useState<number | null>(raw + (fix?.amount ?? 0));
  const { from, to } = periodOf(card, date);
  const closed = to < today;
  const gap = (total ?? 0) - raw;
  return (
    <Sheet title="지금까지 쓴 금액" onClose={onClose} footer={<>
      {fix && <Button tone="dangerSoft" onClick={() => onSave(C.fixSpent(ledger, card, date, null, now), '알림으로 모은 금액으로 되돌림')}>고친 것 지우기</Button>}
      <Button tone="primary" className="flex-1" type="submit" form="spent-form" disabled={total === null}>저장</Button>
    </>}>
      <form id="spent-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (total !== null) onSave(C.fixSpent(ledger, card, date, total, now), '쓴 금액을 고쳤어요'); }}>
        <AmountInput label={`${card.name} · ${shortDate(date)}에 나갈 돈`} value={total} onChange={setTotal} autoFocus />
        <p className="rounded-2xl bg-accent-soft px-4 py-3 text-[15px]" aria-live="polite">
          모인 내역 {won(raw)}{gap !== 0 && <> {gap > 0 ? '+' : '−'} 직접 맞춘 금액 <b>{won(Math.abs(gap))}</b></>}
        </p>
        <p className="text-sm text-sub">
          {closed ? `이용 기간이 끝났으니 명세서의 결제 금액을 그대로 넣으세요.`
            : `${shortDate(from)}부터 지금까지 쓴 돈 중 ${shortDate(date)}에 나갈 금액을 넣으세요. 할부는 이번에 낼 만큼만 넣어요. 앞으로 받는 결제는 여기에 계속 더해져요.`}
        </p>
        <p className="text-sm text-sub">카드 알림에 적힌 누적 금액은 결제일에 나갈 금액과 달라요. 카드 앱의 결제 예정 금액을 보고 넣어 주세요.</p>
      </form>
    </Sheet>
  );
}

/** 카드 앱마다 결제 알림에 꼭 들어가는 말 */
const WORD: Record<string, string> = { hyundai: '승인', woori: '승인', hana: '결제' };
const SEEN = {
  saved: '결제 알림을 잘 받았어요',
  skipped: '알림은 왔지만 결제가 아니라서 넣지 않았어요',
  empty: '연결됐어요. ▶로 시험하면 글이 비어 있는 게 정상이에요. 실제 알림이 왔는데도 이렇게 나오면 4번의 ‘단축어 입력’을 확인해 주세요',
};

/** 카드와 은행이 함께 쓴다. bank면 은행 앱이고 name은 은행, app은 아이폰에 보이는 앱 이름이다 */
export function GuideSheet({ target: card, ledger, cloud, onKey, onClose, onBalance, onDisconnect }: {
  target: { id: string; name: string; app?: string }; ledger: Ledger; cloud: Cloud; onKey: (key: string) => void; onClose: () => void; onBalance?: () => void; onDisconnect?: () => void;
}) {
  const bank = card.id.startsWith('bank-');
  const [copied, setCopied] = useState<'' | 'ok' | 'fail'>('');
  const key = ledger.book?.key;
  const { user, sync } = cloud;
  useEffect(() => { if (user && !key) onKey(C.newKey()); }, [user, key, onKey]);
  // 단축어를 시험하는 동안 받은 것이 바로 보이게 한다
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(() => document.visibilityState === 'visible' && sync(), 10_000);
    return () => clearInterval(timer);
  }, [user, sync]);

  if (!user || !key) {
    return (
      <Sheet title="알림으로 자동 입력" onClose={onClose}>
        <div className="space-y-4 pb-4">
          <p className="text-[15px] text-sub">앱 알림을 받으려면 로그인이 필요해요. 로그인하지 않아도 + 버튼으로 직접 넣을 수 있어요.</p>
          <Button tone="primary" className="w-full" disabled={!cloud.available} onClick={cloud.signIn}>Google로 로그인</Button>
        </div>
      </Sheet>
    );
  }
  const address = `${window.location.origin}/api/card?c=${card.id}&k=${key}`;
  const seen = cloud.seen[card.id];
  const word = WORD[card.id.replace(/-\d+$/, '')] ?? '승인';
  const steps: ReactNode[] = [
    <>아이폰 <b>단축어</b> 앱에서 <b>자동화</b>를 누르고, 새로 만들어 <b>알림</b>을 고르세요.</>,
    <><b>{card.app ?? card.name}</b> 앱을 고르고 <b>활성화됨</b>을 켜세요. <b>필터 추가</b>는 비워 두세요.</>,
    <>동작에서 <b>URL 콘텐츠 가져오기</b>를 찾아 넣고, URL 자리에 위의 주소를 붙여 넣으세요.</>,
    <>그 동작을 펼쳐서 메소드는 <b>POST</b>, 본문 요청은 <b>JSON</b>으로 바꾸세요. 헤더는 그대로 두세요. <b>새로운 필드 추가</b>에서 <b>텍스트</b>를 골라 키는 <b>text</b>, 텍스트는 <b>단축어 입력</b>을 넣으세요.</>,
    <>오른쪽 아래 <b>▶</b>를 눌러 맨 위에 받은 시각이 나타나면 연결된 거예요. 이때는 글이 비어 있는 게 정상이에요.</>,
  ];
  return (
    <Sheet title={bank ? card.name : '알림으로 자동 입력'} onClose={onClose} footer={
      <Button tone="primary" className="flex-1" onClick={() => navigator.clipboard.writeText(address).then(() => setCopied('ok'), () => setCopied('fail'))}>{copied === 'ok' ? '복사했어요' : '주소 복사하기'}</Button>
    }>
      <div className="space-y-4 pb-2">
        <p role="status" className={`rounded-2xl px-4 py-3 text-[15px] ${seen?.result === 'saved' ? 'bg-accent-soft' : 'bg-fill'}`}>
          {seen ? <><b>{format(new Date(seen.at), 'M월 d일 HH:mm')}</b><span className="block">{bank && seen.result === 'saved' ? '입출금 알림을 잘 받았어요' : bank && seen.result === 'skipped' ? '알림은 왔지만 입출금이 아니라서 넣지 않았어요' : SEEN[seen.result]}</span></> : '아직 받은 알림이 없어요'}
        </p>
        {onBalance && (
          <div className="space-y-2">
            <p className="text-[15px]">R1CH 잔고에 <b>이 통장의 돈이 들어 있어야</b> 맞게 계산돼요. 연결하기 전에 지금 잔고를 맞춰 주세요. 통장이 여러 개면 모두 더한 금액이에요.</p>
            <Button className="w-full" onClick={onBalance}>지금 잔고 맞추기</Button>
          </div>
        )}
        <Field label={`${card.name} 주소`}>
          <input readOnly value={address} onFocus={(e) => e.target.select()} className={`${inputClass} truncate`} />
        </Field>
        {copied === 'fail' && <p className="text-sm text-neg">복사가 막혀 있어요. 위 주소를 직접 선택해서 복사해 주세요.</p>}
        <ol className="space-y-3">
          {steps.map((s, i) => (
            <li key={i} className="flex gap-3 text-[15px]"><span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-fill text-[13px] font-semibold">{i + 1}</span><span className="min-w-0 flex-1">{s}</span></li>
          ))}
        </ol>
        {bank && <p className="text-sm text-sub">은행마다 주소가 달라요. 이름과 계좌번호는 지운 뒤 저장해요. {card.app} 앱의 다른 알림도 서버까지는 오지만, 입출금이 아니면 저장하지 않아요. 아이폰이 알림을 건너뛸 때가 있으니 잔고가 다르면 ‘잔고 고치기’로 맞춰 주세요.</p>}
        {!bank && <><p className="text-sm text-sub">받는 것을 확인한 뒤 필터에 ‘{word}’ 포함을 넣으면, 다른 알림은 아예 보내지 않아요.</p>
        <p className="text-sm text-sub">카드마다 주소가 달라요. 이름과 카드번호는 지운 뒤 저장하고, 결제가 아닌 알림은 저장하지 않아요. 아이폰이 알림을 건너뛸 때가 있으니 빠진 결제는 + 버튼으로 넣어 주세요.</p></>}
        {onDisconnect && <button type="button" onClick={onDisconnect} className="block min-h-11 text-[15px] text-neg">연결 끊기</button>}
        <button type="button" onClick={() => { if (window.confirm('주소를 새로 만들면 지금까지 만든 단축어는 멈춰요. 모든 카드와 은행의 주소를 다시 넣어야 해요. 새로 만들까요?')) { onKey(C.newKey()); setCopied(''); } }} className="min-h-11 text-[15px] text-neg">주소 새로 만들기…</button>
      </div>
    </Sheet>
  );
}
