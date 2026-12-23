import { ChevronRight } from 'lucide-react';
import type { Ledger, RecurringTransaction } from '../types';
import { nextOccurrence, shift } from '../lib/ledger';
import { frequencyLabel, shortDate, useText } from '../lib/text';
import { Button } from './ui';

export function RecurringPage({ ledger, today, onAdd, onEdit }: {
  ledger: Ledger; today: string; onAdd: () => void; onEdit: (rule: RecurringTransaction, from: string) => void;
}) {
  const { t, won } = useText();
  const items = ledger.rules
    .map((rule) => {
      const settled = ledger.anchor.settled.includes(`dynamic-${rule.id}-${today}`);
      const start = settled || (ledger.anchor.clearedThrough ?? '') >= today ? shift(today, 1) : today;
      return { rule, next: nextOccurrence(rule, start) };
    })
    .filter((x): x is { rule: RecurringTransaction; next: string } => x.next !== null)
    .sort((a, b) => a.next.localeCompare(b.next));

  const group = (type: 'income' | 'expense', title: string) => {
    const list = items.filter((x) => x.rule.type === type);
    if (!list.length) return null;
    const monthly = list.filter((x) => x.rule.frequency === 'monthly').reduce((s, x) => s + x.rule.amount, 0);
    return (
      <section>
        <div className="mb-2 flex items-baseline justify-between px-1">
          <h2 className="text-[17px] font-semibold">{t(title)}</h2>
          {monthly > 0 && <span className="text-sm text-sub">매월 {won(monthly)}</span>}
        </div>
        <ul className="divide-y divide-line rounded-[26px] bg-card px-4">
          {list.map(({ rule, next }) => (
            <li key={rule.id}>
              <button type="button" onClick={() => onEdit(rule, next)} className="tap flex min-h-16 w-full items-center gap-2 rounded-lg text-left">
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{rule.memo || t(type === 'income' ? '수입' : '지출')}</span>
                  <span className="text-[13px] text-sub">{frequencyLabel(rule)} · 다음 {shortDate(next)}{rule.endDate && ` · ${shortDate(rule.endDate)}까지`}</span>
                </span>
                <span className={`font-semibold ${type === 'income' ? 'text-accent' : 'text-neg'}`}>{won(rule.amount)}</span>
                <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  };

  return (
    <div data-chunk className="mx-auto w-full max-w-xl space-y-6 px-4 pb-36 pt-4">
      {group('income', '반복 수입')}
      {group('expense', '반복 지출')}
      {!items.length && <p className="py-10 text-center text-sub">월급, 카드값, 월세처럼 매달 오가는 돈을 넣어 두면<br />달력에 자동으로 들어가요</p>}
      <Button tone={items.length ? 'plain' : 'primary'} className="w-full" onClick={onAdd}>반복 내역 추가</Button>
      {items.length > 0 && <p className="px-1 text-sm text-sub">여기서 고치면 다음 날짜부터 모두 바뀌어요. 한 달만 고치려면 달력에서 그 날짜를 누르세요.</p>}
    </div>
  );
}
