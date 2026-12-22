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
}

export interface Ledger {
  anchor: Anchor;
  transactions: Transaction[];
  rules: RecurringTransaction[];
  exceptions: RecurringException[];
}

export interface Entry extends Transaction {
  /** 반복 규칙에서 자동으로 만들어진 내역 */
  dynamic: boolean;
  /** 맞춰 둔 잔고에 이미 들어 있어 다시 계산하지 않는 내역 */
  settled: boolean;
  /** 사용자가 정리해서 기록으로만 남은 내역 */
  tidied: boolean;
}

export interface Day {
  entries: Entry[];
  income: number;
  expense: number;
  balance: number | null; // 기준일 이전은 null
}
