import { useState, type ReactNode } from 'react';
import { format } from 'date-fns';
import { ChevronRight } from 'lucide-react';
import type { Ledger } from '../types';
import { emptyLedger } from '../lib/ledger';
import { BANKS } from '../lib/bank';
import { exportText, importText, loadBackups, type Backup } from '../lib/storage';
import { Presence } from '../lib/motion';
import { useText } from '../lib/text';
import type { Cloud } from '../lib/useCloud';
import { Button, inputClass, Segmented, Sheet, Switch } from './ui';

export type Theme = 'system' | 'light' | 'dark';

interface Props {
  ledger: Ledger;
  today: string;
  cloud: Cloud;
  theme: Theme;
  onTheme: (t: Theme) => void;
  showBalance: boolean;
  onToggleBalance: () => void;
  onTidy: () => void;
  onBank: (id: string) => void;
  onSignOut: () => void;
  /** 지우지 못했으면 false */
  onDeleteAccount: () => Promise<boolean>;
  /** 전체를 바꾸는 작업. 직전 상태는 자동 백업된다. */
  onReplace: (next: Ledger, reason: string, message: string) => void;
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 px-1 text-[17px] font-semibold">{title}</h2>
      <div className="space-y-3 rounded-[26px] bg-card p-4">{children}</div>
    </section>
  );
}

export function SettingsPage({ ledger, today, cloud, theme, onTheme, showBalance, onToggleBalance, onTidy, onBank, onSignOut, onDeleteAccount, onReplace }: Props) {
  const { t } = useText();
  const [open, setOpen] = useState<'export' | 'import' | 'backups' | 'wipe' | 'leave' | null>(null);
  const close = () => setOpen(null);
  const statusText = { idle: '연결 중', syncing: '저장 중', saved: '모든 기기에 저장됨', error: '저장하지 못했어요. 이 기기에는 남아 있어요' }[cloud.status];

  return (
    <div data-chunk className="mx-auto w-full max-w-xl space-y-6 px-4 pb-36 pt-4">
      <Group title={t('지난 내역 정리')}>
        <p className="text-[15px] text-sub">오늘까지의 내역을 기록으로 넘기고 지금 잔고에서 새로 시작해요. 지워지는 내역은 없고, 달력의 ‘지난 날짜 보기’에서 볼 수 있어요.</p>
        <Button tone="primary" className="w-full" onClick={onTidy}>정리하기</Button>
        <Button className="w-full" onClick={() => setOpen('backups')}>이전 상태로 되돌리기</Button>
      </Group>

      <Group title="동기화">
        {cloud.user ? (
          <>
            <div>
              <p className="truncate">{cloud.user.email}</p>
              <p role="status" className={`text-sm ${cloud.status === 'error' ? 'text-neg' : 'text-sub'}`}>{statusText}</p>
            </div>
            <div className="flex gap-2">
              {cloud.status === 'error' && <Button className="flex-1" onClick={cloud.sync}>다시 시도</Button>}
              <Button className="flex-1" onClick={onSignOut}>로그아웃</Button>
            </div>
            <button type="button" onClick={() => setOpen('leave')} className="min-h-11 text-[15px] text-neg">탈퇴…</button>
          </>
        ) : (
          <>
            <p className="text-[15px] text-sub">로그인하면 핸드폰과 PC에서 같은 내역을 볼 수 있어요.</p>
            <Button className="w-full" onClick={cloud.signIn} disabled={!cloud.available}>Google로 로그인</Button>
            {!cloud.available && <p className="text-sm text-sub">이 주소에는 로그인 설정이 되어 있지 않아요.</p>}
          </>
        )}
      </Group>

      <Group title="은행 입출금 자동 입력">
        <p className="text-[15px] text-sub">은행 앱의 입금, 출금 알림을 받아 달력에 바로 넣어요. 아이폰(iOS 27 이상)에서 쓸 수 있어요.</p>
        <ul className="divide-y divide-line">
          {BANKS.map((b) => {
            const seen = cloud.seen[b.id];
            const on = ledger.book?.banks?.some((x) => x.id === b.id);
            return (
              <li key={b.id}>
                <button type="button" onClick={() => onBank(b.id)} className="tap flex min-h-13 w-full items-center gap-2 rounded-lg text-left">
                  <span className="flex-1">{b.name}</span>
                  <span className="text-[15px] text-sub">{!on ? '연결하기' : seen ? `${format(new Date(seen.at), 'M월 d일 HH:mm')}에 받음` : '아직 받은 알림 없음'}</span>
                  <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      </Group>

      <Group title="화면">
        <div className="flex items-center gap-3">
          <div className="flex-1"><p>예상 잔고 표시</p><p className="text-sm text-sub">달력에 그날 남을 돈도 함께 보여줘요</p></div>
          <Switch checked={showBalance} onChange={onToggleBalance} label="예상 잔고 표시" />
        </div>
        <Segmented label="화면 테마" value={theme} onChange={onTheme} options={[{ value: 'system', label: '기기 설정' }, { value: 'light', label: '밝게' }, { value: 'dark', label: '어둡게' }]} />
      </Group>

      <Group title="데이터">
        <div className="flex gap-2">
          <Button className="flex-1" onClick={() => setOpen('export')}>내보내기</Button>
          <Button className="flex-1" onClick={() => setOpen('import')}>불러오기</Button>
        </div>
        <button type="button" onClick={() => setOpen('wipe')} className="min-h-11 text-[15px] text-neg">{t('전체 삭제')}…</button>
      </Group>

      <About />

      <Presence>{open === 'export' && <ExportSheet ledger={ledger} onClose={close} />}</Presence>
      <Presence>{open === 'import' && <ImportSheet today={today} onClose={close} onImport={(l) => { close(); onReplace(l, '불러오기 전', '데이터를 불러왔어요'); }} />}</Presence>
      <Presence>{open === 'backups' && <BackupsSheet onClose={close} onRestore={(b) => { close(); onReplace(b.ledger, '되돌리기 전', '이전 상태로 되돌렸어요'); }} />}</Presence>
      <Presence>{open === 'wipe' && <WipeSheet onClose={close} onWipe={() => { close(); onReplace(emptyLedger(today), '전체 삭제 전', '모두 삭제했어요'); }} />}</Presence>
      <Presence>{open === 'leave' && <LeaveSheet onClose={close} onLeave={onDeleteAccount} />}</Presence>
    </div>
  );
}

function About() {
  return (
    <footer className="flex items-start gap-3 px-1 pt-2">
      <img src="/icon.svg" alt="" className="size-12 shrink-0" />
      <div className="min-w-0 flex-1 text-[13px] text-sub">
        <p className="flex items-baseline justify-between gap-3">
          <span className="text-[15px] font-semibold text-ink">R1CH</span>
          <span>버전 {__APP_VERSION__}</span>
        </p>
        <p lang="en">
          {['Recursive', 'Intelligence', 'for', 'Cash', 'Heuristics'].map((w) => (
            <span key={w}>{w === 'for' ? w : <><b className="font-semibold text-ink">{w[0]}</b>{w.slice(1)}</>} </span>
          ))}
        </p>
        <a href="/privacy.html" className="-mb-3 inline-flex min-h-11 items-center text-accent">개인정보 처리방침</a>
      </div>
    </footer>
  );
}

function ExportSheet({ ledger, onClose }: { ledger: Ledger; onClose: () => void }) {
  const [text] = useState(() => exportText(ledger));
  const [state, setState] = useState<'' | 'ok' | 'fail'>('');
  return (
    <Sheet title="내보내기" onClose={onClose} footer={
      <Button tone="primary" className="flex-1" onClick={() => navigator.clipboard.writeText(text).then(() => setState('ok'), () => setState('fail'))}>
        {state === 'ok' ? '복사했어요' : '복사하기'}
      </Button>
    }>
      <p className="mb-3 text-[15px] text-sub">이 글을 메모장 등에 붙여 넣어 보관하세요. 불러오기에 넣으면 지금 상태로 돌아와요.</p>
      <textarea readOnly aria-label="백업 텍스트" value={text} onFocus={(e) => e.target.select()} className={`${inputClass} h-36 break-all py-3`} />
      {state === 'fail' && <p className="mt-2 text-sm text-neg">복사가 막혀 있어요. 위 글을 직접 선택해서 복사해 주세요.</p>}
    </Sheet>
  );
}

function ImportSheet({ today, onClose, onImport }: { today: string; onClose: () => void; onImport: (l: Ledger) => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState(false);
  return (
    <Sheet title="불러오기" onClose={onClose} footer={
      <Button tone="primary" className="flex-1" disabled={!text.trim()} onClick={() => { try { onImport(importText(text, today)); } catch { setError(true); } }}>
        지금 데이터를 이걸로 바꾸기
      </Button>
    }>
      <p className="mb-3 text-[15px] text-sub">내보내기에서 복사한 글을 붙여 넣으세요. 지금 데이터는 자동으로 백업돼요.</p>
      <textarea aria-label="백업 텍스트" value={text} onChange={(e) => { setText(e.target.value); setError(false); }} className={`${inputClass} h-36 break-all py-3`} />
      {error && <p role="alert" className="mt-2 text-sm text-neg">읽을 수 없는 글이에요. 처음부터 끝까지 복사했는지 확인해 주세요.</p>}
    </Sheet>
  );
}

function BackupsSheet({ onClose, onRestore }: { onClose: () => void; onRestore: (b: Backup) => void }) {
  const { won } = useText();
  const [list] = useState(loadBackups);
  return (
    <Sheet title="이전 상태로 되돌리기" onClose={onClose}>
      <p className="mb-2 text-[15px] text-sub">크게 바꾸기 직전 상태를 이 기기에 최근 10개까지 보관해요.</p>
      <ul className="divide-y divide-line">
        {list.map((b) => (
          <li key={b.at} className="flex items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p>{b.reason}</p>
              <p className="text-[13px] text-sub">{format(new Date(b.at), 'M월 d일 HH:mm')} · 내역 {b.ledger.transactions.length}건, 반복 {b.ledger.rules.length}건, 잔고 {won(b.ledger.anchor.balance)}</p>
            </div>
            <Button onClick={() => onRestore(b)}>되돌리기</Button>
          </li>
        ))}
        {!list.length && <li className="py-6 text-sub">아직 백업이 없어요</li>}
      </ul>
    </Sheet>
  );
}

function WipeSheet({ onClose, onWipe }: { onClose: () => void; onWipe: () => void }) {
  const [text, setText] = useState('');
  return (
    <Sheet title="전체 삭제" onClose={onClose} footer={<Button tone="danger" className="flex-1" disabled={text.trim() !== '삭제'} onClick={onWipe}>반복 내역까지 모두 삭제</Button>}>
      <p className="mb-3 text-[15px]">월급, 카드값 같은 <b>반복 내역과 앞으로의 내역까지 모두</b> 지워져요. 지난 내역을 치우기만 하려면 ‘지난 내역 정리’를 쓰세요.</p>
      <label className="block text-sm text-sub">계속하려면 “삭제”라고 입력하세요
        <input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" className={`${inputClass} mt-1`} />
      </label>
    </Sheet>
  );
}

function LeaveSheet({ onClose, onLeave }: { onClose: () => void; onLeave: () => Promise<boolean> }) {
  const [text, setText] = useState('');
  const [state, setState] = useState<'' | 'busy' | 'fail'>('');
  const leave = async () => {
    setState('busy');
    if (await onLeave()) onClose();
    else setState('fail');
  };
  return (
    <Sheet title="탈퇴" onClose={onClose} footer={<Button tone="danger" className="flex-1" disabled={text.trim() !== '탈퇴' || state === 'busy'} onClick={leave}>{state === 'busy' ? '지우는 중' : '계정과 내역 모두 지우기'}</Button>}>
      <p className="mb-3 text-[15px]">계정, 클라우드의 내역, 이 기기의 내역과 백업이 <b>모두 지워지고 되돌릴 수 없어요.</b> 남겨 두고 싶으면 먼저 ‘내보내기’로 복사해 두세요. 다른 기기에 남은 내역은 그 기기에서 로그아웃하면 지워져요.</p>
      <label className="block text-sm text-sub">계속하려면 “탈퇴”라고 입력하세요
        <input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" className={`${inputClass} mt-1`} />
      </label>
      {state === 'fail' && <p role="alert" className="mt-2 text-sm text-neg">탈퇴하지 못했어요. 지워진 내역은 없어요. 잠시 후 다시 시도해 주세요.</p>}
    </Sheet>
  );
}
