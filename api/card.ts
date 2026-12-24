/**
 * 아이폰 단축어가 카드 앱 알림을 보내는 곳: POST /api/card?c=카드&k=열쇠
 * 은행 앱은 c가 'bank-'로 시작한다. 이름과 카드번호, 계좌번호를 지우고, 결제나 입출금으로 보이는 알림만 저장한다. 인증번호 같은 다른 알림은 저장하지 않는다.
 */
const LIMIT = 1000;

/** 단축어에서 칸 이름을 어떻게 적었든 글만 모은다 */
function strings(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (typeof v === 'number') return [String(v)];
  return v && typeof v === 'object' ? Object.values(v).flatMap(strings) : [];
}

/** '홍*동님'에서 본인 이름의 모양을 알아내, 같은 글에 그대로 적힌 본인 이름도 지운다 */
function hideOwner(text: string): string {
  const masked = /(?<![가-힣*])([가-힣][가-힣*]{1,4})\s*님/.exec(text)?.[1];
  if (!masked?.includes('*')) return text;
  const name = masked.replace(/\*/g, '[가-힣]');
  // 두 글자 이름은 다른 낱말과 겹치기 쉬워 따로 떨어져 있을 때만 지운다
  return text.replace(new RegExp(masked.length > 2 ? name : `(?<![가-힣])${name}(?![가-힣])`, 'g'), ' 내 계좌 ');
}

export function clean(text: string): string {
  return hideOwner(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[가-힣*○]{2,6}\s*님\s*,?/g, ' ')
    .replace(/\(\s*[\d*]{3,5}\s*\)/g, '')
    .replace(/(^|\s)\d\*\d\*(?=\s|$)/g, '$1')
    .replace(/\d{4}[-\s]?[\d*]{4}[-\s]?[\d*]{4}[-\s]?[\d*]{3,4}/g, '')
    .replace(/\d{2,6}-[\d*]{2,6}-[\d*]{3,8}(-[\d*]+)?|\d{3,6}\*{2,}\d{2,4}/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export const looksLikePayment = (text: string) =>
  !/인증\s*번호|인증\s*코드|비밀\s*번호|\(광고\)/.test(text) && /\d/.test(text) && /승인|취소|일시불|할부|결제/.test(text);

export const looksLikeTransfer = (text: string) =>
  !/인증\s*번호|인증\s*코드|비밀\s*번호|광고|이벤트|혜택|하면|하세요|드려요/.test(text) && /\d/.test(text) && /입금|출금|토스뱅크[^]*결제|결제[^]*토스뱅크/.test(text);

async function rateOf(currency: string): Promise<number | null> {
  try {
    const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=${currency}&symbols=KRW`, { signal: AbortSignal.timeout(4000) });
    return Number((await res.json()).rates.KRW) || null;
  } catch {
    return null;
  }
}

export async function POST(request: Request): Promise<Response> {
  const reply = (status: number, result: string) => Response.json({ result }, { status, headers: { 'Cache-Control': 'no-store' } });
  const query = new URL(request.url).searchParams;
  const [key, card] = [query.get('k') ?? '', query.get('c') ?? ''];
  if (!/^[\w-]{40,64}$/.test(key) || !/^[a-z0-9-]{1,40}$/.test(card)) return reply(403, 'bad address');

  const body = await request.text();
  if (body.length > 20_000) return reply(413, 'too long');
  let raw = body;
  try {
    raw = strings(JSON.parse(body)).join('\n');
  } catch {
    // JSON이 아니면 받은 글 그대로 읽는다
  }
  const text = clean(raw).slice(0, LIMIT);
  const result = !text ? 'empty' : (card.startsWith('bank-') ? looksLikeTransfer : looksLikePayment)(text) ? 'saved' : 'skipped';
  const currency = result === 'saved' && !card.startsWith('bank-') ? /\b([A-Z]{3})\s*\d/.exec(text)?.[1] : undefined;

  const { VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: anon } = process.env;
  if (!url || !anon) return reply(503, 'not configured');
  const res = await fetch(`${url}/rest/v1/rpc/card_receive`, {
    method: 'POST',
    headers: { apikey: anon, 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: key, card, result, message: result === 'saved' ? text : null, fx: currency ? await rateOf(currency) : null }),
  });
  if (!res.ok) {
    console.error('card_receive failed', res.status);
    return reply(502, 'try again');
  }
  const stored = await res.json();
  return stored === 'ok' ? reply(200, result) : stored === 'full' ? reply(507, 'open the app first') : reply(403, 'bad address');
}
