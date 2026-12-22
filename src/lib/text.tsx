import { createContext, useContext } from 'react';
import { format, parseISO } from 'date-fns';
import { ko } from 'date-fns/locale';
import type { RecurringTransaction } from '../types';

/** 제목을 다섯 번 누르면 켜지는 이스터에그 */
export const ComradeContext = createContext(false);

const COMRADE: Record<string, string> = {
  'Balance Calendar': '자금 류통 달력',
  달력: '류통 장부', 반복: '배급계획', 설정: '통제실',
  '오늘 잔고': '금일 보관량', '잔고 맞추기': '보관량 총화', '석 달 안 최저': '석 달 내 최저 보관량',
  수입: '배급', 지출: '소모', 금액: '액수', 내용: '사연', 날짜: '공작 날자',
  저장: '보존하기', 삭제: '숙청', 추가: '동향 보고', 되돌리기: '원상 복구',
  '내역 추가': '동향 등록', '내역 수정': '과업 교정', '반복 수입': '정기 배급', '반복 지출': '정기 소모',
  '지난 내역 정리': '지난 과업 총화', '전체 삭제': '자료 혁명', '지난달 보기': '지난 달력 덧붙이기',
};

export function useText() {
  const comrade = useContext(ComradeContext);
  const unit = comrade ? '억 원' : '원';
  return {
    comrade,
    unit,
    t: (s: string) => (comrade ? (COMRADE[s] ?? s) : s),
    won: (n: number) => `${n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('ko-KR')}${unit}`,
    monthTitle: (d: Date) => (comrade ? `주체 ${d.getFullYear() - 1911}년 ${d.getMonth() + 1}월` : format(d, 'yyyy년 M월')),
  };
}

/** 달력 칸에 들어가는 짧은 표기 */
export function compact(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  const cut = (v: number, digits: number) => (Math.trunc(v * 10 ** digits) / 10 ** digits).toLocaleString('ko-KR');
  if (abs >= 1e8) return `${sign}${cut(abs / 1e8, 2)}억`;
  if (abs >= 1e4) return `${sign}${cut(abs / 1e4, abs >= 1e7 ? 0 : 1)}만`;
  return sign + abs.toLocaleString('ko-KR');
}

export const dateLabel = (day: string) => format(parseISO(day), 'M월 d일 EEEE', { locale: ko });
export const shortDate = (day: string) => format(parseISO(day), 'M월 d일');

export function frequencyLabel(r: Pick<RecurringTransaction, 'frequency' | 'startDate' | 'customInterval'>): string {
  const start = parseISO(r.startDate);
  switch (r.frequency) {
    case 'daily': return '매일';
    case 'weekly': return `매주 ${format(start, 'EEEE', { locale: ko })}`;
    case 'monthly': return `매월 ${start.getDate()}일`;
    case 'custom': return `${r.customInterval ?? 1}일마다`;
  }
}
