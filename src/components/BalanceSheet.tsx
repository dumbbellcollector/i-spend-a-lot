import { useState } from 'react';
import type { Entry, Ledger } from '../types';
import { setBalance } from '../lib/ledger';
import { useText } from '../lib/text';
import { AmountInput, Button, Sheet } from './ui';

export function BalanceSheet({ ledger, today, entries, current, clear, showBalance, onClose, onSave }: {
  ledger: Ledger; today: string; entries: Entry[]; current: number; clear: boolean; showBalance: boolean; onClose: () => void; onSave: (next: Ledger) => void;
}) {
  const { t, won } = useText();
  const [balance, setAmount] = useState<number | null>(current);
  const active = entries.filter((e) => e.isActive);
  // 이미 통장에서 빠져나간(들어온) 것으로 볼 오늘 내역
  const [done, setDone] = useState(() => new Set(active.map((e) => e.id)));
  const removed = ledger.transactions.filter((x) => x.date <= today).length;
  const kept = ledger.transactions.length - removed;

  return (
    <Sheet
      title={t(clear ? '지난 내역 정리' : '잔고 맞추기')}
      onClose={onClose}
      footer={
        <Button tone="primary" className="flex-1" onClick={() => onSave(setBalance(ledger, today, balance ?? 0, [...done], clear))}>
          {clear ? '오늘까지 내역 정리하기' : '이 금액으로 맞추기'}
        </Button>
      }
    >
      <div className="space-y-4">
        {(showBalance || !clear) && <AmountInput label="지금 통장에 있는 돈" value={balance} onChange={setAmount} autoFocus allowNegative />}
        {clear ? (
          <dl className="divide-y divide-line rounded-xl bg-fill px-4 text-[15px]">
            <div className="py-3"><dt className="font-semibold">지워지는 것</dt><dd className="text-sub">오늘까지의 내역{removed > 0 && ` (직접 넣거나 고친 ${removed}건 포함)`}</dd></div>
            <div className="py-3"><dt className="font-semibold">남는 것</dt><dd className="text-sub">반복 수입·지출 전부, 내일부터의 내역{kept > 0 && ` (직접 넣거나 고친 ${kept}건 포함)`}</dd></div>
            <div className="py-3 text-sub">정리하기 전 상태는 자동으로 백업돼요. 설정에서 언제든 되돌릴 수 있어요.</div>
          </dl>
        ) : (
          <>
            {active.length > 0 && (
              <fieldset>
                <legend className="text-sm text-sub">오늘 내역 중 이미 빠져나갔거나 들어온 것</legend>
                {active.map((e) => (
                  <label key={e.id} className="flex min-h-12 items-center gap-3 border-b border-line">
                    <input type="checkbox" className="size-5 accent-[var(--accent)]" checked={done.has(e.id)}
                      onChange={() => setDone((s) => { const n = new Set(s); if (!n.delete(e.id)) n.add(e.id); return n; })} />
                    <span className="flex-1 truncate">{e.memo || t(e.type === 'income' ? '수입' : '지출')}</span>
                    <span>{e.type === 'income' ? '+' : '−'}{won(e.amount)}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <p className="text-sm text-sub">앞으로의 잔고를 이 금액부터 다시 계산해요. 내역은 지워지지 않아요.</p>
          </>
        )}
      </div>
    </Sheet>
  );
}
