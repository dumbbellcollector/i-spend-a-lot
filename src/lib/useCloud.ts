import { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import type { Ledger } from '../types';
import type { CloudRow } from './cloudRow';
import { boxFor, collect, type Seen } from './inbox';
import { dayKey, isEmpty, same } from './ledger';
import { addBackup, loadBase, saveBase, wasSyncedByOldApp } from './storage';
import { getSupabase } from './supabase';
import { syncOnce, type Remote } from './sync';

export type SyncStatus = 'idle' | 'syncing' | 'saved' | 'error';

function remoteFor(db: SupabaseClient, userId: string): Remote {
  const table = () => db.from('user_sync');
  return {
    async fetch() {
      const { data, error } = await table().select('*').eq('user_id', userId).maybeSingle();
      if (error) throw error;
      return data as CloudRow | null;
    },
    async insert(row) {
      const { data, error } = await table().insert(row).select().maybeSingle();
      if (error?.code === '23505') return null;
      if (error) throw error;
      return data as CloudRow;
    },
    async update(row, version) {
      const { data, error } = await table().update(row).eq('user_id', userId).eq('updated_at', version).select().maybeSingle();
      if (error) throw error;
      return data as CloudRow | null;
    },
  };
}

interface Store {
  ledger: Ledger;
  get(): Ledger;
  set(l: Ledger): void;
}

export function useCloud(store: Store) {
  const db = getSupabase();
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<SyncStatus>('idle');
  const [conflict, setConflict] = useState<Ledger | null>(null);
  const [seen, setSeen] = useState<Seen>({});
  const userId = user?.id;
  const running = useRef<Promise<boolean> | null>(null);
  const storeRef = useRef(store);
  storeRef.current = store;

  useEffect(() => {
    if (!db) return;
    const { data } = db.auth.onAuthStateChange((_event, session) => setUser(session?.user ?? null));
    return () => data.subscription.unsubscribe();
  }, [db]);

  const sync = useCallback(async (): Promise<boolean> => {
    if (!db || !userId) return false;
    // 진행 중이면 끝난 뒤 한 번 더 돌려 마지막 변경까지 보낸다
    while (running.current) await running.current;
    const run = async () => {
      setStatus('syncing');
      try {
        const once = () => syncOnce(userId, dayKey(new Date()), remoteFor(db, userId), {
          get: () => storeRef.current.get(),
          set: (l) => storeRef.current.set(l),
          getBase: () => loadBase(userId),
          setBase: (l) => saveBase(userId, l),
          trustCloud: () => wasSyncedByOldApp(userId),
          backup: addBackup,
        });
        const result = await once();
        if (result.kind === 'ok') {
          // 카드 알림을 못 받아도 내역 저장은 성공한 것이다. 서버에 남아 있으니 다음에 다시 받는다
          const store = { get: () => storeRef.current.get(), set: (l: Ledger) => storeRef.current.set(l) };
          await collect(boxFor(db, userId), store, async () => (await once()).kind === 'ok').then(setSeen, (e) => console.error('card inbox failed', e));
        }
        setConflict(result.kind === 'conflict' ? result.cloud : null);
        setStatus(result.kind === 'ok' ? 'saved' : 'idle');
        return result.kind === 'ok';
      } catch (e) {
        console.error('sync failed', e);
        setStatus('error');
        return false;
      } finally {
        running.current = null;
      }
    };
    running.current = run();
    return running.current;
  }, [db, userId]);

  // 로그인 직후, 화면으로 돌아올 때, 다시 온라인이 될 때
  useEffect(() => {
    if (!userId) return;
    sync();
    const onVisible = () => document.visibilityState === 'visible' && sync();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [userId, sync]);

  // 내용이 바뀌면 잠시 뒤 저장
  useEffect(() => {
    if (!userId) return;
    const base = loadBase(userId);
    if (base ? same(base, store.ledger) : isEmpty(store.ledger)) return;
    const timer = setTimeout(sync, 700);
    return () => clearTimeout(timer);
  }, [store.ledger, userId, sync]);

  const signIn = async () => {
    if (!db) return;
    if (window.self !== window.top) {
      // AI Studio 미리보기처럼 틀 안에서 열리면 구글 로그인이 막히므로 새 창에서 연다
      window.open(window.location.href, '_blank', 'noopener');
      return;
    }
    const { error } = await db.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${window.location.origin}/` } });
    if (error) setStatus('error');
  };

  const signOut = async () => {
    await db?.auth.signOut();
    setUser(null);
    setStatus('idle');
    setConflict(null);
  };

  /** 계정과 클라우드의 내역을 완전히 지운다. 실패하면 아무것도 지우지 않고 false */
  const deleteAccount = async (): Promise<boolean> => {
    if (!db || !userId) return false;
    while (running.current) await running.current;
    const { error } = await db.rpc('delete_my_account');
    if (error) {
      console.error('delete account failed', error);
      return false;
    }
    await db.auth.signOut({ scope: 'local' });
    setUser(null);
    setStatus('idle');
    setConflict(null);
    return true;
  };

  /** 처음 연결할 때 어느 쪽을 쓸지 고른다. 고르지 않은 쪽은 백업에 남는다. */
  const resolveConflict = (keep: 'cloud' | 'local') => {
    if (!conflict || !userId) return;
    if (keep === 'cloud') {
      addBackup(store.get(), '이 기기에 있던 데이터');
      store.set(conflict);
    } else {
      addBackup(conflict, '클라우드에 있던 데이터');
    }
    saveBase(userId, conflict);
    setConflict(null);
    sync();
  };

  return { available: !!db, user, status, conflict, seen, sync, signIn, signOut, deleteAccount, resolveConflict, dismissConflict: () => setConflict(null) };
}
export type Cloud = ReturnType<typeof useCloud>;
