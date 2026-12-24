import pako from 'pako';
import type { Ledger } from '../types';
import { adoptCards, emptyLedger, fromLegacy, same } from './ledger';
import { parseLegacyJson, parseLegacyText, type LegacyData } from './legacyImport';

const LEDGER = 'bc_ledger';
const BACKUPS = 'bc_backups';
const BASE = 'bc_sync_base';
/** 이 기기가 서버에 등록한 카드 열쇠 */
export const CARD_KEY = 'bc_card_key';
const OLD = ['initialBalance', 'transactions', 'recurringTransactions', 'recurringExceptions', 'months'].map((k) => `cashFlow_${k}`);
const MAX_BACKUPS = 10;

const read = <T,>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
};

export function loadLedger(today: string): Ledger {
  const saved = read<Ledger>(LEDGER);
  if (saved?.anchor) {
    const adopted = adoptCards(saved);
    if (adopted !== saved) addBackup(saved, '카드값을 카드 탭으로 옮기기 전');
    return adopted;
  }
  const transactions = read<any[]>(OLD[1]) ?? [];
  const rules = read<any[]>(OLD[2]) ?? [];
  // 예전 앱의 기본값(100만원)만 있고 내역이 없으면 빈 상태로 본다
  const initial = Number(localStorage.getItem(OLD[0]) ?? 0);
  if (!transactions.length && !rules.length && (initial === 1000000 || !initial)) return emptyLedger(today);
  return fromLegacy(initial, { transactions, rules, exceptions: read<any[]>(OLD[3]) ?? [] }, today);
}

export const saveLedger = (l: Ledger) => localStorage.setItem(LEDGER, JSON.stringify(l));

export interface SyncBase {
  userId: string;
  ledger: Ledger;
}
export const loadBase = (userId: string) => {
  const base = read<SyncBase>(BASE);
  return base?.userId === userId ? adoptCards(base.ledger) : null;
};
export const saveBase = (userId: string, ledger: Ledger) => localStorage.setItem(BASE, JSON.stringify({ userId, ledger }));

/** 이 업데이트 전부터 클라우드와 동기화해 온 기기인지 */
export const wasSyncedByOldApp = (userId: string) => localStorage.getItem(`cashFlow_synced_${userId}`) === 'true';

export function wipeLocal(userId?: string) {
  [LEDGER, BACKUPS, BASE, CARD_KEY, ...OLD].forEach((k) => localStorage.removeItem(k));
  if (userId) localStorage.removeItem(`cashFlow_synced_${userId}`);
}

// ---------- 자동 백업 ----------

export interface Backup {
  at: string;
  reason: string;
  ledger: Ledger;
}
export const loadBackups = () => read<Backup[]>(BACKUPS) ?? [];
export function addBackup(ledger: Ledger, reason: string) {
  const list = loadBackups();
  if (list[0] && same(list[0].ledger, ledger)) return;
  localStorage.setItem(BACKUPS, JSON.stringify([{ at: new Date().toISOString(), reason, ledger }, ...list].slice(0, MAX_BACKUPS)));
}

// ---------- 텍스트로 내보내기 / 가져오기 ----------

export function exportText(l: Ledger): string {
  let binary = '';
  for (const b of pako.deflate('v4|' + JSON.stringify(l))) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function importText(raw: string, today: string): Ledger {
  const text = raw.trim();
  let inflated = '';
  try {
    inflated = pako.inflate(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)), { to: 'string' });
  } catch {
    // 압축 형식이 아니면 아래의 가장 오래된 형식으로 읽는다
  }
  if (inflated.startsWith('v4|')) {
    const l = JSON.parse(inflated.slice(3)) as Ledger;
    if (!l.anchor || !Array.isArray(l.transactions) || !Array.isArray(l.rules) || !Array.isArray(l.exceptions)) throw new Error('bad v4');
    return adoptCards(l);
  }
  const d: LegacyData = parseLegacyText(inflated) ?? parseLegacyJson(text);
  return fromLegacy(d.initialBalance, { transactions: d.transactions, rules: d.recurringTransactions, exceptions: d.recurringExceptions }, today);
}
