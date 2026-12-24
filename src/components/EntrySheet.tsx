import { useMemo, useState } from 'react';
import { addDays, parseISO } from 'date-fns';
import type { Entry, FrequencyType, Ledger, RecurringTransaction, TransactionType } from '../types';
import * as L from '../lib/ledger';
import { frequencyLabel, shortDate, useText } from '../lib/text';
import { AmountInput, Button, inputClass, Segmented, Sheet } from './ui';

export type Editing =
  | { mode: 'new'; date: string; repeat?: boolean }
  | { mode: 'entry'; entry: Entry }
  | { mode: 'rule'; rule: RecurringTransaction; from: string };

type Repeat = 'none' | FrequencyType;
const REPEATS: { value: Repeat; label: string }[] = [
  { value: 'none', label: '안 함' }, { value: 'monthly', label: '매월' }, { value: 'weekly', label: '매주' },
  { value: 'daily', label: '매일' }, { value: 'custom', label: '며칠마다' },
];
const STEPS = [-100000, -10000, 10000, 100000];

export function EntrySheet({ editing, ledger, showBalance, onClose, onSave }: {
  editing: Editing; ledger: Ledger; showBalance: boolean; onClose: () => void; onSave: (next: Ledger, message: string) => void;
}) {
  const { t, won } = useText();
  const entry = editing.mode === 'entry' ? editing.entry : null;
  // 규칙이 이미 지워졌거나 끝난 뒤 남은 내역은 일반 내역처럼 다룬다
  const rule =
    editing.mode === 'rule' ? editing.rule
      : ledger.rules.find((r) => r.id === entry?.recurringId && (!r.endDate || r.endDate >= entry!.date));
  const source = entry ?? (editing.mode === 'rule' ? editing.rule : null);
  const from = editing.mode === 'rule' ? editing.from : entry?.date ?? '';

  const [type, setType] = useState<TransactionType>(source?.type ?? 'expense');
  const [amount, setAmount] = useState<number | null>(source?.amount ?? null);
  const [memo, setMemo] = useState(source?.memo ?? '');
  const [date, setDate] = useState(editing.mode === 'new' ? editing.date : from);
  const [scope, setScope] = useState<'one' | 'all'>(editing.mode === 'rule' ? 'all' : 'one');
  const [repeat, setRepeat] = useState<Repeat>(rule?.frequency ?? (editing.mode === 'new' && editing.repeat ? 'monthly' : 'none'));
  const [interval, setInterval] = useState(rule?.customInterval ?? 30);
  const [endDate, setEndDate] = useState(rule?.endDate ?? '');

  const series = !!rule && scope === 'all';
  const showRepeat = !rule || series;
  const badEnd = showRepeat && repeat !== 'none' && !!endDate && endDate < date;
  const valid = !!amount && !!date && !badEnd;

  const next = useMemo(() => {
    if (!valid) return null;
    const values = { type, amount: amount!, memo: memo.trim(), date };
    const ruleValues = (frequency: FrequencyType) => ({
      type, amount: amount!, memo: memo.trim(), startDate: date, endDate: endDate || undefined, frequency,
      customInterval: frequency === 'custom' ? Math.max(1, interval) : undefined,
    });
    if (series) {
      if (repeat === 'none') return L.addTransaction(L.endRule(ledger, rule!.id, from), values);
      return L.changeRule(ledger, rule!.id, from, ruleValues(repeat), entry && !entry.dynamic ? entry.id : undefined);
    }
    if (!rule && repeat !== 'none') return L.addRule(entry ? L.deleteEntry(ledger, entry) : ledger, ruleValues(repeat));
    return entry ? L.editEntry(ledger, entry, values) : L.addTransaction(ledger, values);
  }, [valid, type, amount, memo, date, endDate, interval, repeat, series, ledger, rule, entry, from]);

  const effect = useMemo(() => {
    if (!next || !showBalance) return null;
    const until = L.dayKey(addDays(parseISO(date), 92));
    const after = L.computeDays(next, date, until);
    const dip = [...after].find(([, d]) => d.balance !== null && d.balance < 0);
    return { before: L.balanceOn(ledger, date), after: after.get(date)!.balance, dip: dip?.[0] };
  }, [next, ledger, date, showBalance]);

  const name = memo.trim() || source?.memo || t(type === 'income' ? '수입' : '지출');
  const save = () => next && onSave(next, source ? `${name} 수정함` : `${name} 추가함`);
  const remove = () => {
    if (series) onSave(L.endRule(ledger, rule!.id, from), `${name} 반복 삭제함`);
    else if (entry) onSave(L.deleteEntry(ledger, entry), `${name} 삭제함`);
  };

  return (
    <Sheet
      title={t(source ? '내역 수정' : '내역 추가')}
      onClose={onClose}
      footer={<>
        {source && <Button tone="dangerSoft" onClick={remove}>{rule ? (series ? '이후 모두 삭제' : '이번만 삭제') : t('삭제')}</Button>}
        <Button tone="primary" className="flex-1" type="submit" form="entry-form" disabled={!valid}>{t('저장')}</Button>
      </>}
    >
      <form id="entry-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {entry && rule && (
          <Segmented label="바꿀 범위" value={scope} onChange={(v) => {
              setScope(v);
              setDate(from);
              // 카드값은 쓴 금액에 따라 달라진다. '이후 모두'에서 고치는 것은 반복 내역의 예상 금액이다
              if (entry.card && amount === (v === 'all' ? entry.amount : rule.amount)) setAmount(v === 'all' ? rule.amount : entry.amount);
            }}
            options={[{ value: 'one', label: `이번만 (${shortDate(from)})` }, { value: 'all', label: '이후 모두' }]} />
        )}
        {entry?.card && (
          <p className="text-sm text-sub">{scope === 'all' ? '쓴 금액을 아직 모를 때 넣는 예상 금액이에요' : `카드 탭에 모인 금액은 ${won(entry.card.spent)}이에요. 여기서 고치면 이번 달은 고친 금액을 써요`}</p>
        )}
        {!source && (
          <Segmented<TransactionType> label="구분" value={type} onChange={setType} options={[{ value: 'expense', label: t('지출') }, { value: 'income', label: t('수입') }]} />
        )}
        <div>
          <AmountInput label={t('금액')} value={amount} onChange={setAmount} autoFocus />
          {source && (
            <div className="mt-2 grid grid-cols-4 gap-2">
              {STEPS.map((s) => (
                <button key={s} type="button" onClick={() => setAmount((a) => Math.max(0, (a ?? 0) + s) || null)} className="press min-h-11 rounded-full bg-fill text-[15px]">
                  {s > 0 ? '+' : '−'}{Math.abs(s) / 10000}만
                </button>
              ))}
            </div>
          )}
        </div>
        {effect && effect.after !== null && (
          <p className={`rounded-2xl px-4 py-3 text-[15px] ${effect.dip ? 'bg-neg-soft' : 'bg-accent-soft'}`} aria-live="polite">
            {shortDate(date)} 잔고 {effect.before !== effect.after && effect.before !== null && <span className="text-sub">{won(effect.before)} → </span>}
            <b>{won(effect.after)}</b>
            {effect.dip && <span className="block text-neg">{shortDate(effect.dip)}에 잔고가 마이너스가 돼요</span>}
          </p>
        )}
        {effect && effect.after === null && <p className="text-sm text-sub">정리한 날짜라서 앞으로의 잔고에는 영향이 없어요</p>}

        <label className="block text-sm text-sub">{t('내용')}
          <input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="예: 신한카드" autoComplete="off" enterKeyHint="done" className={`${inputClass} mt-1`} />
        </label>
        <label className="block text-sm text-sub">{series ? '다음 날짜' : t('날짜')}
          <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={`${inputClass} mt-1`} />
        </label>
        {source && (
          <Segmented<TransactionType> label="구분" value={type} onChange={setType} options={[{ value: 'expense', label: t('지출') }, { value: 'income', label: t('수입') }]} />
        )}
        {showRepeat && (
          <div className="grid grid-cols-2 gap-3 *:min-w-0">
            <label className="block text-sm text-sub">반복
              <select value={repeat} onChange={(e) => setRepeat(e.target.value as Repeat)} className={`${inputClass} mt-1`}>
                {REPEATS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </label>
            {repeat !== 'none' && (
              <label className="block text-sm text-sub">종료일 (선택)
                <input type="date" value={endDate} min={date} onChange={(e) => setEndDate(e.target.value)} className={`${inputClass} mt-1`} />
              </label>
            )}
            {repeat === 'custom' && (
              <label className="block text-sm text-sub">간격 (일)
                <input type="number" inputMode="numeric" min={1} value={interval || ''} onChange={(e) => setInterval(Number(e.target.value))} className={`${inputClass} mt-1`} />
              </label>
            )}
            {repeat !== 'none' && !badEnd && date && (
              <p className="col-span-2 text-sm text-sub">
                {frequencyLabel({ frequency: repeat, startDate: series && date === from ? rule!.startDate : date, customInterval: interval })} 자동으로 들어가요
              </p>
            )}
            {badEnd && <p className="col-span-2 text-sm text-neg">종료일이 날짜보다 빨라요</p>}
          </div>
        )}
      </form>
    </Sheet>
  );
}
