export type TransactionType = 'income' | 'expense';
export type FrequencyType = 'daily' | 'weekly' | 'monthly' | 'custom';

export interface Transaction {
  id: string;
  date: string; // yyyy-MM-dd (예전 데이터는 ISO 문자열이며 읽을 때 변환한다)
  type: TransactionType;
  amount: number;
  memo: string;
  isActive: boolean;
  recurringId?: string;
  isRecurring?: boolean;
}

export interface RecurringTransaction {
  id: string;
  type: TransactionType;
  amount: number;
  memo: string;
  startDate: string;
  endDate?: string;
  frequency: FrequencyType;
  customInterval?: number;
}

export interface RecurringException {
  recurringId: string;
  date: string;
  isActive?: boolean;
  isDeleted?: boolean;
}

/** 잔고 기준점: `date` 하루가 끝났을 때의 실제 통장 잔고. 이후 잔고는 전부 여기서부터 계산한다. */
export interface Anchor {
  date: string;
  balance: number;
  /** 기준일 내역 중 이미 balance에 반영된 것들의 id */
  settled: string[];
  /** 예전 정리 기능이 지운 날짜. 이날까지의 반복 내역은 만들지 않는다 (새로 쓰지는 않음) */
  clearedThrough?: string;
  /** 사용자가 마지막으로 정리한 날. 이날까지의 기록은 흐리게 보인다 */
  tidiedThrough?: string;
  /** 잔고를 맞춘 때 (yyyy-MM-ddTHH:mm). 그 전에 오간 돈은 이미 잔고에 들어 있다 */
  at?: string;
}

export interface Card {
  /** 'hyundai'처럼 짧은 이름. 단축어가 부르는 주소에 들어간다 */
  id: string;
  name: string;
  payDay: number; // 1~28
  /** 이날까지 쓴 돈이 바로 다음 결제일에 나간다. 31은 말일 */
  closeDay: number;
  /** 예전에는 반복 내역이 카드값을 달력에 넣었다. adoptCards가 옮긴 뒤에는 비어 있다 */
  ruleIds: string[];
  /** 한 달 예상 금액 */
  expected?: number;
  /** 이날부터 카드가 직접 달력에 카드값을 넣는다 */
  start?: string;
  /** 기록을 시작한 날. 그 전에 시작한 이용 기간은 일부만 기록돼 있다 */
  since: string;
}

export interface Purchase {
  id: string;
  cardId: string;
  at: string; // yyyy-MM-ddTHH:mm
  merchant: string;
  /** 원화. 해외 결제는 어림값이고, 환율을 모르면 0 */
  amount: number;
  months: number; // 1은 일시불
  foreign?: string; // 'USD 22'
  /** 취소됨. 취소한 알림의 id와 표식, 직접 취소했으면 'manual' */
  canceled?: string;
  /** 승인 기록 없이 취소만 온 것 */
  orphan?: boolean;
  /** 같은 알림이 두 번 와도 한 번만 넣기 위한 표식 */
  mark?: string;
}

/** 결제인지 읽어내지 못한 알림 */
export interface Notice {
  id: string;
  cardId: string;
  at: string;
  text: string;
}

/** 은행 앱에서 받은 입출금. 내역 자체는 transactions에 같은 id로 들어간다 */
export interface BankItem {
  id: string;
  bankId: string;
  at: string;
  type: TransactionType;
  amount: number;
  mark: string;
  /** 두 통장 사이 이체로 짝지어진 상대 */
  pair?: string;
  /** 예정해 둔 이 내역과 같은 돈인지 물어볼 것 */
  ask?: { id: string; date: string };
}

export interface CardBook {
  /** 단축어 주소에 들어가는 열쇠 */
  key?: string;
  cards: Card[];
  purchases: Purchase[];
  notices: Notice[];
  /** 연결한 은행. 'bank-kb'처럼 적는다 */
  banks?: { id: string }[];
  bankLog?: BankItem[];
}

export interface Ledger {
  anchor: Anchor;
  transactions: Transaction[];
  rules: RecurringTransaction[];
  exceptions: RecurringException[];
  book?: CardBook;
}

export interface Entry extends Transaction {
  /** 반복 규칙에서 자동으로 만들어진 내역 */
  dynamic: boolean;
  /** 맞춰 둔 잔고에 이미 들어 있어 다시 계산하지 않는 내역 */
  settled: boolean;
  /** 사용자가 정리해서 기록으로만 남은 내역 */
  tidied: boolean;
  /** 카드값이면 지금까지 쓴 금액과 금액의 근거 */
  card?: { spent: number; estimated: boolean };
}

export interface Day {
  entries: Entry[];
  income: number;
  expense: number;
  balance: number | null; // 기준일 이전은 null
}
