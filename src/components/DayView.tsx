import { CreditCard, Repeat } from 'lucide-react';
import type { Day, Entry } from '../types';
import { useText } from '../lib/text';
import { Button, Switch } from './ui';

/** 하루의 내역. 모바일은 시트 안, PC는 오른쪽 패널에 들어간다. */
export function DayView({ day, showBalance, sources, onEdit, onToggle, onAdd }: {
  day: Day; showBalance: boolean; sources: Map<string, string>; onEdit: (e: Entry) => void; onToggle: (e: Entry) => void; onAdd: () => void;
}) {
  const { t, won } = useText();
  return (
    <div>
      {showBalance && <p className="text-sm text-sub">
        {day.balance === null ? '지난 내역이에요. 앞으로의 잔고에는 영향이 없어요' : <>이날 잔고 <b className={`text-base ${day.balance < 0 ? 'text-neg' : 'text-ink'}`}>{won(day.balance)}</b></>}
      </p>}
      <ul className="my-3 divide-y divide-line">
        {day.entries.map((e) => (
          <li key={e.id} className="flex items-center">
            <button type="button" onClick={() => onEdit(e)} className={`tap flex min-h-15 min-w-0 flex-1 items-center gap-3 rounded-lg text-left ${e.isActive ? '' : 'opacity-50'}`}>
              <span className="min-w-0 flex-1">
                <span className={`block truncate ${e.isActive ? '' : 'line-through'} ${e.tidied ? 'italic text-faint' : ''}`}>{e.memo || t(e.type === 'income' ? '수입' : '지출')}</span>
                {(e.isRecurring || e.tidied || sources.has(e.id)) && (
                  <span className="flex items-center gap-1 text-[13px] text-sub">
                    {e.isRecurring && <>{e.recurringId?.startsWith('card-') ? <CreditCard className="size-3.5" aria-hidden /> : <Repeat className="size-3.5" aria-hidden />}{sources.get(e.id) ?? (e.card ? (e.card.estimated ? `예상 · 지금까지 ${won(e.card.spent)}` : '카드로 쓴 금액') : e.recurringId?.startsWith('card-') ? '카드값 (따로 고침)' : e.dynamic ? '반복' : '반복 (따로 고침)')}</>}
                    {!e.isRecurring && sources.get(e.id)}
                    {e.tidied && <span>{(e.isRecurring || sources.has(e.id)) && '· '}정리됨</span>}
                  </span>
                )}
              </span>
              <span className={`shrink-0 ${e.tidied ? 'italic text-faint' : `font-semibold ${e.type === 'income' ? 'text-accent' : 'text-neg'}`}`}>{e.tidied && '('}{e.type === 'income' ? '+' : '−'}{won(e.amount)}{e.tidied && ')'}</span>
            </button>
            {day.balance !== null && !e.settled && <Switch checked={e.isActive} onChange={() => onToggle(e)} label={`${e.memo || '내역'} 계산에 넣기`} />}
          </li>
        ))}
        {!day.entries.length && <li className="py-6 text-sub">내역이 없어요</li>}
      </ul>
      <Button className="w-full" onClick={onAdd}>{t('내역 추가')}</Button>
    </div>
  );
}
