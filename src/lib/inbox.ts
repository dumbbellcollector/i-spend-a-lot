import type { SupabaseClient } from '@supabase/supabase-js';
import type { Ledger } from '../types';
import { receiveBank } from './bank';
import { newKey, receive, setKey, type InboxRow } from './cards';
import { CARD_KEY } from './storage';

/** 카드별로 단축어가 마지막에 보낸 때와 결과 */
export type Seen = Record<string, { at: string; result: 'saved' | 'skipped' | 'empty' }>;

export interface Box {
  /** 다른 계정이 이미 쓰는 열쇠면 false */
  register(hash: string): Promise<boolean>;
  close(): Promise<void>;
  read(): Promise<{ rows: InboxRow[]; seen: Seen }>;
  remove(ids: string[]): Promise<void>;
}

export function boxFor(db: SupabaseClient, userId: string): Box {
  const must = <T,>({ data, error }: { data: T; error: unknown }) => {
    if (error) throw error;
    return data;
  };
  return {
    async register(hash) {
      const { error } = await db.from('card_keys').upsert({ user_id: userId, key_hash: hash });
      if (error?.code === '23505') return false;
      if (error) throw error;
      return true;
    },
    async close() {
      must(await db.from('card_keys').delete().eq('user_id', userId));
      must(await db.from('card_inbox').delete().eq('user_id', userId));
    },
    async read() {
      const [rows, keys] = await Promise.all([
        db.from('card_inbox').select('id, card, message, fx, received_at').order('received_at').limit(500),
        db.from('card_keys').select('seen').maybeSingle(),
      ]);
      return { rows: (must(rows) ?? []) as InboxRow[], seen: ((must(keys) as { seen: Seen } | null)?.seen ?? {}) };
    },
    async remove(ids) {
      // 주소가 너무 길어지지 않게 나눠서 지운다
      for (let i = 0; i < ids.length; i += 100) must(await db.from('card_inbox').delete().in('id', ids.slice(i, i + 100)));
    },
  };
}

const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * 동기화가 끝난 뒤 부른다. 서버에 쌓인 알림을 장부에 옮기고, 저장된 것이 확인된 뒤에만 서버에서 지운다.
 * 카드를 쓰지 않으면 서버에 아무것도 묻지 않는다.
 */
export async function collect(box: Box, store: { get(): Ledger; set(l: Ledger): void }, save: () => Promise<boolean>): Promise<Seen> {
  const key = store.get().book?.key;
  if (!key) {
    if (localStorage.getItem(CARD_KEY)) {
      await box.close();
      localStorage.removeItem(CARD_KEY);
    }
    return {};
  }
  const hash = await sha256(key);
  if (localStorage.getItem(CARD_KEY) !== hash) {
    if (!(await box.register(hash))) {
      store.set(setKey(store.get(), newKey()));
      return {};
    }
    localStorage.setItem(CARD_KEY, hash);
  }
  const { rows, seen } = await box.read();
  if (rows.length) {
    const before = store.get();
    const next = receiveBank(receive(before, rows), rows);
    if (next !== before) store.set(next);
    if (await save()) await box.remove(rows.map((r) => r.id));
  }
  return seen;
}
