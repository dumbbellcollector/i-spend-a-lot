// 예전 버전이 내보낸 백업 텍스트(v1~v3)를 읽는 코드. 새로 내보낼 때는 쓰지 않는다.
import { format } from 'date-fns';
import LZString from 'lz-string';
import type { FrequencyType, RecurringException, RecurringTransaction, Transaction } from '../types';

export interface LegacyData {
  initialBalance: number;
  transactions: Transaction[];
  recurringTransactions: RecurringTransaction[];
  recurringExceptions: RecurringException[];
}

const fromBase36 = (str: string): number => {
  if (str.startsWith('-')) return -parseInt(str.slice(1), 36);
  return parseInt(str, 36);
};

const addDaysToDate = (baseStr: string, days: number): string => {
  const base = new Date(baseStr);
  base.setDate(base.getDate() + days);
  return format(base, 'yyyy-MM-dd');
};

const deserializeDataV2 = (serialized: string): { initialBalance: number; transactions: Transaction[] } => {
  if (!serialized.includes('#')) {
    throw new Error('Invalid format');
  }
  
  const [header, txSection] = serialized.split('#');
  const headerParts = header.split('|');
  if (headerParts[0] !== 'v2') {
    throw new Error('Unsupported version');
  }
  
  const initialBalance = fromBase36(headerParts[1]);
  const baseDateStr = headerParts[2];
  
  const transactionsList: Transaction[] = [];
  if (txSection.trim()) {
    const txParts = txSection.split(';');
    txParts.forEach(txStr => {
      if (!txStr.trim()) return;
      const parts = txStr.split(',');
      const offset = fromBase36(parts[0]);
      const typeCode = parts[1];
      const amount = fromBase36(parts[2]);
      const isActive = parts[3] === '1';
      
      let unescapedMemo = parts.slice(4).join(',');
      unescapedMemo = unescapedMemo
        .replace(/\\c/g, ',')
        .replace(/\\s/g, ';')
        .replace(/\\b/g, '|')
        .replace(/\\h/g, '#')
        .replace(/\\\\/g, '\\');
      
      const date = addDaysToDate(baseDateStr, offset);
      const id = Date.now().toString(36) + '-' + Math.random().toString(36).substr(2, 5);
      
      transactionsList.push({
        id,
        date,
        type: typeCode === 'I' ? 'income' : 'expense',
        amount,
        memo: unescapedMemo,
        isActive
      });
    });
  }
  
  return { initialBalance, transactions: transactionsList };
};

const unescapeStr = (str: string): string => {
  if (!str) return '';
  return str
    .replace(/\\c/g, ',')
    .replace(/\\s/g, ';')
    .replace(/\\b/g, '|')
    .replace(/\\h/g, '#')
    .replace(/\\\\/g, '\\');
};

const deserializeDataV3 = (serialized: string): {
  initialBalance: number;
  transactions: Transaction[];
  recurringTransactions: RecurringTransaction[];
  recurringExceptions: RecurringException[];
} => {
  const sections = serialized.split('#');
  const header = sections[0];
  const headerParts = header.split('|');
  if (headerParts[0] !== 'v3') {
    throw new Error('Unsupported version');
  }

  const initialBalance = fromBase36(headerParts[1]);
  const baseDateStr = headerParts[2];

  const transactionsList: Transaction[] = [];
  const recurringList: RecurringTransaction[] = [];
  const exceptionsList: RecurringException[] = [];

  const recIdNewMap = new Map<string, string>(); // oldMappedId (e.g., "0", "1") -> newUniqueId

  // Section 2: Recurring rules (Parsed first to rebuild recIdNewMap mapping context)
  const recSection = sections[2];
  if (recSection && recSection.trim()) {
    recSection.split(';').forEach(recStr => {
      if (!recStr.trim()) return;
      const parts = recStr.split(',');
      if (parts.length < 8) return;
      const oldMappedId = parts[0];
      const typeCode = parts[1];
      const amount = fromBase36(parts[2]);
      const startOffset = fromBase36(parts[3]);
      const endOffsetStr = parts[4];
      const freqCode = parts[5];
      const customIntervalStr = parts[6];

      let memo = parts.slice(7).join(',');
      memo = unescapeStr(memo);

      const startDate = addDaysToDate(baseDateStr, startOffset);
      const endDate = endOffsetStr ? addDaysToDate(baseDateStr, fromBase36(endOffsetStr)) : undefined;

      let frequency: FrequencyType = 'monthly';
      if (freqCode === 'D') frequency = 'daily';
      else if (freqCode === 'W') frequency = 'weekly';
      else if (freqCode === 'C') frequency = 'custom';

      const customInterval = customIntervalStr ? fromBase36(customIntervalStr) : undefined;
      
      const newId = 'rec-' + Math.random().toString(36).substr(2, 9);
      recIdNewMap.set(oldMappedId, newId);

      recurringList.push({
        id: newId,
        type: typeCode === 'I' ? 'income' : 'expense',
        amount,
        memo,
        startDate,
        endDate,
        frequency,
        customInterval
      });
    });
  }

  // Section 1: Transactions
  let txCounter = 0;
  const txSection = sections[1];
  if (txSection && txSection.trim()) {
    txSection.split(';').forEach(txStr => {
      if (!txStr.trim()) return;
      const parts = txStr.split(',');
      if (parts.length < 7) return;
      const offset = fromBase36(parts[0]);
      const typeCode = parts[1];
      const amount = fromBase36(parts[2]);
      const isActive = parts[3] === '1';
      const isRecurring = parts[4] === '1';
      const oldRecId = parts[5];
      const newRecId = oldRecId ? (recIdNewMap.get(oldRecId) ?? oldRecId) : undefined;
      
      let memo = parts.slice(6).join(',');
      memo = unescapeStr(memo);

      const date = addDaysToDate(baseDateStr, offset);
      const id = 'imp-' + Date.now().toString(36) + '-' + (txCounter++).toString(36) + '-' + Math.random().toString(36).substr(2, 4);

      transactionsList.push({
        id,
        date,
        type: typeCode === 'I' ? 'income' : 'expense',
        amount,
        memo,
        isActive,
        isRecurring,
        recurringId: newRecId
      });
    });
  }

  // Section 3: Exceptions
  const excSection = sections[3];
  if (excSection && excSection.trim()) {
    excSection.split(';').forEach(excStr => {
      if (!excStr.trim()) return;
      const parts = excStr.split(',');
      if (parts.length < 4) return;
      const oldRecId = parts[0];
      const newRecId = recIdNewMap.get(oldRecId) ?? oldRecId;
      const offset = fromBase36(parts[1]);
      const activeStr = parts[2];
      const delStr = parts[3];

      const date = addDaysToDate(baseDateStr, offset);
      const isActive = activeStr === '1' ? true : (activeStr === '0' ? false : undefined);
      const isDeleted = delStr === '1' ? true : undefined;

      exceptionsList.push({
        recurringId: newRecId,
        date,
        isActive,
        isDeleted
      });
    });
  }

  return {
    initialBalance,
    transactions: transactionsList,
    recurringTransactions: recurringList,
    recurringExceptions: exceptionsList
  };
};

/** pako로 푼 텍스트(v2|, v3|) */
export function parseLegacyText(text: string): LegacyData | null {
  if (text.startsWith('v3|')) return deserializeDataV3(text);
  if (text.startsWith('v2|')) return { ...deserializeDataV2(text), recurringTransactions: [], recurringExceptions: [] };
  return null;
}

/** 가장 오래된 JSON 형식 */
export function parseLegacyJson(raw: string): LegacyData {
  const decoded =
    LZString.decompressFromEncodedURIComponent(raw) || LZString.decompressFromBase64(raw) || decodeURIComponent(atob(raw));
  const data = JSON.parse(decoded);
  if (data.v === 1) {
    return {
      initialBalance: data.i,
      transactions: data.t.map((t: any[]) => ({
        id: t[0], date: t[1], type: t[2] === 'I' ? 'income' : 'expense', amount: Number(t[3]), memo: t[4], isActive: Boolean(t[5]),
      })),
      recurringTransactions: [],
      recurringExceptions: [],
    };
  }
  if (typeof data.initialBalance !== 'number' || !Array.isArray(data.transactions)) throw new Error('unknown format');
  return {
    initialBalance: data.initialBalance,
    transactions: data.transactions,
    recurringTransactions: data.recurringTransactions ?? [],
    recurringExceptions: data.recurringExceptions ?? [],
  };
}
