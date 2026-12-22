import type { Ledger } from '../types';
import { decodeRow, encodeRow, type CloudRow } from './cloudRow';
import { isEmpty, merge, same } from './ledger';

export interface Remote {
  fetch(): Promise<CloudRow | null>;
  /** 이미 줄이 있으면 null */
  insert(row: CloudRow): Promise<CloudRow | null>;
  /** 그 사이 다른 기기가 저장했으면(version 불일치) null */
  update(row: CloudRow, version: string): Promise<CloudRow | null>;
}

export interface Local {
  get(): Ledger;
  set(l: Ledger): void;
  getBase(): Ledger | null;
  setBase(l: Ledger): void;
  trustCloud(): boolean;
  backup(l: Ledger, reason: string): void;
}

export type SyncResult = { kind: 'ok' } | { kind: 'conflict'; cloud: Ledger };

/** 항상 받아서 합친 뒤에만 저장한다. 다른 기기의 변경을 모른 채 덮어쓰는 경로는 없다. */
export async function syncOnce(userId: string, today: string, remote: Remote, local: Local): Promise<SyncResult> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await remote.fetch();
    if (!row) {
      const mine = local.get();
      if (isEmpty(mine)) return { kind: 'ok' };
      if (await remote.insert(encodeRow(userId, mine, today))) {
        local.setBase(mine);
        return { kind: 'ok' };
      }
      continue;
    }

    const cloud = decodeRow(row, today);
    const mine = local.get();
    const base = local.getBase();
    let next: Ledger;
    if (base) next = merge(base, mine, cloud);
    else if (isEmpty(mine) || same(mine, cloud)) next = cloud;
    else if (local.trustCloud()) {
      local.backup(mine, '클라우드 데이터로 바꾸기 전');
      next = cloud;
    } else if (isEmpty(cloud)) next = mine;
    else return { kind: 'conflict', cloud };

    if (!same(next, mine)) local.set(next);
    if (!same(next, cloud) && !(await remote.update(encodeRow(userId, next, today), row.updated_at))) continue;
    local.setBase(next);
    return { kind: 'ok' };
  }
  throw new Error('다른 기기와 동시에 저장 중이에요. 잠시 후 다시 시도할게요');
}
