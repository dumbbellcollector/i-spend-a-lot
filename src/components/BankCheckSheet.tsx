import type { Ledger } from '../types';
import { answer, bankOf, type questions, type bankNotices } from '../lib/bank';
import { removeNotice } from '../lib/cards';
import { shortDate, useText } from '../lib/text';
import { Button, Sheet } from './ui';

/** 예정해 둔 내역과 같은 돈인지, 읽지 못한 은행 알림이 무엇인지 사용자에게 묻는다 */
export function BankCheckSheet({ questions: list, notices, ledger, onClose, onSave, onAdd }: {
  questions: ReturnType<typeof questions>; notices: ReturnType<typeof bankNotices>; ledger: Ledger;
  onClose: () => void; onSave: (next: Ledger, message: string) => void; onAdd: (date: string) => void;
}) {
  const { won } = useText();
  return (
    <Sheet title="확인할 입출금" onClose={onClose}>
      <ul className="divide-y divide-line pb-2">
        {list.map(({ item, tx, plan }) => (
          <li key={item.id} className="space-y-3 py-4">
            <p className="text-[15px]">
              {shortDate(tx.date)} <b>{tx.memo}</b> {won(tx.amount)}{tx.type === 'income' ? ' 입금' : ' 출금'}이<br />
              예정해 둔 {shortDate(plan.date)} <b>{plan.memo}</b> {won(plan.amount)}과 같은 돈인가요?
            </p>
            <div className="flex gap-2">
              <Button className="flex-1" onClick={() => onSave(answer(ledger, item.id, false), '따로 두었어요')}>다른 돈</Button>
              <Button tone="primary" className="flex-1" onClick={() => onSave(answer(ledger, item.id, true), `${plan.memo || '예정 내역'}에 합쳤어요`)}>같은 돈</Button>
            </div>
          </li>
        ))}
        {notices.map((n) => (
          <li key={n.id} className="space-y-3 py-4">
            <p className="text-sm text-sub">{bankOf(n.cardId)?.name} · {shortDate(n.at.slice(0, 10))} {n.at.slice(11)} · 읽지 못했어요</p>
            <p className="whitespace-pre-wrap text-[15px]">{n.text}</p>
            <div className="flex gap-2">
              <Button className="flex-1" onClick={() => onSave(removeNotice(ledger, n.id), '알림 삭제함')}>삭제</Button>
              <Button className="flex-1" onClick={() => onAdd(n.at.slice(0, 10))}>직접 넣기</Button>
            </div>
          </li>
        ))}
        {!list.length && !notices.length && <li className="py-6 text-sub">모두 확인했어요</li>}
      </ul>
    </Sheet>
  );
}
