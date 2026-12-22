import { useState } from 'react';
import type { Entry, Ledger } from '../types';
import { tidy } from '../lib/ledger';
import { useText } from '../lib/text';
import { AmountInput, Button, Sheet } from './ui';

export function TidySheet({ ledger, today, entries, current, showBalance, onClose, onSave }: {
  ledger: Ledger; today: string; entries: Entry[]; current: number; showBalance: boolean; onClose: () => void; onSave: (next: Ledger) => void;
}) {
  const { t, won } = useText();
  const [balance, setBalance] = useState<number | null>(current);
  const active = entries.filter((e) => e.isActive);
  const [done, setDone] = useState(() => new Set(active.map((e) => e.id)));
  const toggle = (id: string) =>
    setDone((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });

  return (
    <Sheet
      title={t('지난 내역 정리')}
      onClose={onClose}
      footer={<Button tone="primary" className="flex-1" onClick={() => onSave(tidy(ledger, today, balance ?? 0, [...done]))}>오늘까지 내역 정리하기</Button>}
    >
      <div className="space-y-4">
        {showBalance && <AmountInput label="지금 통장에 있는 돈" value={balance} onChange={setBalance} autoFocus allowNegative />}
        {showBalance && active.length > 0 && (
          <fieldset>
            <legend className="text-sm text-sub">오늘 내역 중 이미 빠져나갔거나 들어온 것</legend>
            {active.map((e) => (
              <label key={e.id} className="flex min-h-12 items-center gap-3 border-b border-line">
                <input type="checkbox" className="size-5 accent-[var(--accent)]" checked={done.has(e.id)} onChange={() => toggle(e.id)} />
                <span className="flex-1 truncate">{e.memo || t(e.type === 'income' ? '수입' : '지출')}</span>
                <span>{e.type === 'income' ? '+' : '−'}{won(e.amount)}</span>
              </label>
            ))}
          </fieldset>
        )}
        <p className="rounded-2xl bg-fill px-4 py-3 text-[15px]">
          지워지는 내역은 없어요. 오늘까지의 내역은 (흐린 괄호) 기록으로 남고{showBalance ? ', 앞으로의 잔고는 이 금액부터 다시 계산해요' : ' 계산에서 빠져요'}. 달력 맨 위 ‘지난 날짜 보기’에서 볼 수 있어요.
        </p>
      </div>
    </Sheet>
  );
}
