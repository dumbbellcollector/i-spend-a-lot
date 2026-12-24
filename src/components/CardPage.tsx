import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Card, Ledger, Notice, Purchase } from '../types';
import { isFix, payDateFor, shares } from '../lib/billing';
import { outlook } from '../lib/cards';
import { dateLabel, shortDate, useText } from '../lib/text';
import { Button } from './ui';
import type { CardPanel } from './CardSheets';

const PAGE = 60;
const short = (name: string) => name.replace(/\s*카드$/, '') || name;

export function CardPage({ ledger, today, onOpen }: { ledger: Ledger; today: string; onOpen: (p: CardPanel) => void }) {
  const { t, won } = useText();
  const [limit, setLimit] = useState(PAGE);
  const { cards = [], purchases = [] } = ledger.book ?? {};
  const notices = ledger.book?.notices.filter((n) => !n.cardId.startsWith('bank-')) ?? [];
  const bills = useMemo(
    () => (ledger.book?.cards ?? []).map((card) => ({ card, ...outlook(ledger, card, today) })).sort((a, b) => a.date.localeCompare(b.date)),
    [ledger, today],
  );
  const open = (p: Purchase) => {
    const card = cards.find((c) => c.id === p.cardId);
    onOpen(card && isFix(p) ? { kind: 'spent', card, date: payDateFor(card, p.at.slice(0, 10)) } : { kind: 'buy', purchase: p });
  };
  const names = new Map(cards.map((c) => [c.id, short(c.name)]));
  const recent = useMemo(() => [...purchases].sort((a, b) => b.at.localeCompare(a.at)), [purchases]);
  const groups: [string, Purchase[]][] = [];
  for (const p of recent.slice(0, limit)) {
    const day = p.at.slice(0, 10);
    if (groups[groups.length - 1]?.[0] !== day) groups.push([day, []]);
    groups[groups.length - 1][1].push(p);
  }

  if (!cards.length) {
    return (
      <div data-chunk className="mx-auto w-full max-w-xl px-4 pb-36 pt-4">
        <p className="py-10 text-center text-sub">카드를 추가하면 쓴 돈이 여기에 모이고<br />달력에는 결제일에 나갈 금액만 들어가요</p>
        <Button tone="primary" className="w-full" onClick={() => onOpen({ kind: 'card' })}>카드 추가</Button>
      </div>
    );
  }
  return (
    <div data-chunk className="mx-auto w-full max-w-xl space-y-6 px-4 pb-36 pt-4">
      <section aria-label="다음 카드값">
        <ul className="divide-y divide-line rounded-[26px] bg-card px-4">
          {bills.map((b) => <Bill key={b.card.id} {...b} onOpen={() => onOpen({ kind: 'card', card: b.card })} />)}
        </ul>
        <div className="mt-1 flex justify-between px-1 text-[15px] text-accent">
          <button type="button" onClick={() => onOpen({ kind: 'card' })} className="min-h-11">카드 추가</button>
          <button type="button" onClick={() => onOpen({ kind: 'buy' })} className="min-h-11">쓴 내역 추가</button>
        </div>
      </section>

      {notices.length > 0 && (
        <section>
          <h2 className="mb-2 px-1 text-[17px] font-semibold">읽지 못한 알림</h2>
          <ul className="divide-y divide-line rounded-[26px] bg-card px-4">
            {notices.map((n: Notice) => (
              <li key={n.id}>
                <button type="button" onClick={() => onOpen({ kind: 'buy', notice: n })} className="tap flex min-h-16 w-full items-center gap-2 rounded-lg py-2 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-[15px]">{n.text}</span>
                    <span className="text-[13px] text-sub">{names.get(n.cardId)} · {shortDate(n.at.slice(0, 10))} {n.at.slice(11)}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {groups.map(([day, list]) => (
        <section key={day}>
          <h2 className="mb-2 px-1 text-[15px] font-semibold text-sub">{dateLabel(day)}</h2>
          <ul className="divide-y divide-line rounded-[26px] bg-card px-4">
            {list.map((p) => {
              const note = p.orphan ? '취소만 받음' : p.canceled ? '취소됨' : [p.foreign, p.months > 1 && `${p.months}개월 할부 · 월 ${won(shares(p)[1])}`].filter(Boolean).join(' · ');
              return (
                <li key={p.id}>
                  <button type="button" onClick={() => open(p)} className="tap flex min-h-15 w-full flex-col justify-center rounded-lg py-2 text-left">
                    <span className="flex w-full justify-between gap-3">
                      <span className={`truncate ${p.canceled ? 'text-sub line-through' : ''}`}>{p.merchant || t('지출')}</span>
                      <span className={`shrink-0 ${p.canceled ? 'text-sub line-through' : 'font-semibold text-neg'}`}>{p.foreign && !p.amount ? '금액 모름' : `${p.foreign ? '약 ' : isFix(p) && p.amount > 0 ? '+' : ''}${won(p.amount)}`}</span>
                    </span>
                    <span className="flex w-full flex-wrap justify-between gap-x-3 text-[13px] text-sub">
                      <span className="max-w-full truncate">{names.get(p.cardId)} · {p.at.slice(11)}</span>
                      {note && <span className="shrink-0">{note}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {recent.length > limit && <Button className="w-full" onClick={() => setLimit(limit + PAGE)}>더 보기</Button>}
      {!recent.length && !notices.length && (
        <div className="space-y-4 pt-2 text-center">
          <p className="text-sub">아직 쓴 내역이 없어요</p>
          <Button className="w-full" onClick={() => onOpen({ kind: 'guide', cardId: bills[0].card.id })}>알림으로 자동 입력하기</Button>
        </div>
      )}
    </div>
  );
}

function Bill({ card, date, amount, spent, inCalendar, later, onOpen }: { card: Card; onOpen: () => void } & ReturnType<typeof outlook>) {
  const { won } = useText();
  return (
    <li>
      <button type="button" onClick={onOpen} className="tap flex min-h-18 w-full items-center gap-2 rounded-lg py-2.5 text-left">
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3">
            <span className="truncate text-[17px] font-semibold">{card.name}</span>
            <span className="shrink-0 text-[19px] font-semibold text-neg">{amount > 0 && '−'}{won(amount)}</span>
          </span>
          <span className="flex flex-wrap justify-between gap-x-3 text-[13px] text-sub">
            <span className="shrink-0">{shortDate(date)}에 나가요</span>
            {amount !== spent && <span className="shrink-0">예상{spent > 0 && ` · 지금까지 ${won(spent)}`}</span>}
          </span>
          {later && later.spent > 0 && (
            <span className="flex justify-between gap-3 text-[13px] text-sub"><span>그다음 {shortDate(later.date)}</span><span className="shrink-0">지금까지 {won(later.spent)}</span></span>
          )}
          {!inCalendar && <span className="block text-[13px] text-neg">이번 카드값은 달력에서 빠져 있어요</span>}
        </span>
        <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />
      </button>
    </li>
  );
}
