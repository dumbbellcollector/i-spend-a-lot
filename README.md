<img src="public/icon.svg" width="96" alt="">

# R1CH

**R**ecursive **I**ntelligence for **C**ash **H**euristics

앞으로 오갈 돈을 달력에 적어 두면, 날마다 얼마가 남을지 보여줍니다.

**[앱 열기](https://i-spend-a-lot.vercel.app)** · [개인정보 처리방침](https://i-spend-a-lot.vercel.app/privacy.html)

<img src="docs/screenshot.png" width="320" alt="날짜마다 수입과 지출, 예상 잔고가 적힌 달력 화면">

> A calendar that shows how much money you will have left on any future day. The interface is in Korean.

## 할 수 있는 것

- **예상 잔고:** 날짜마다 수입(파랑), 지출(빨강), 그날 남을 돈이 보입니다.
- **카드값:** 카드 탭에 결제일, 이용 마감일, 한 달 예상 금액을 넣으면 달력에 들어갑니다. 알림이 빠졌으면 지금까지 쓴 금액을 고칠 수 있습니다.
- **반복 내역:** 월급, 월세, 계좌이체는 한 번만 넣습니다. 특정 달의 금액만 따로 고칠 수도 있습니다.
- **카드:** 카드로 쓴 돈을 모아 두고, 달력에는 결제일에 나갈 금액만 넣습니다. 취소와 할부도 계산합니다. 아이폰(iOS 27 이상)에서는 단축어로 카드 앱 알림을 자동으로 받을 수 있습니다. 만드는 순서는 앱의 **카드** 탭에 있습니다.
- **은행 입출금:** 국민은행과 토스뱅크의 입금, 출금 알림을 받아 달력에 바로 넣습니다. 예정해 둔 월급이나 카드값과 같은 돈이면 하나로 합칩니다. **설정**에서 연결합니다.
- **잔고 고치기:** **오늘** 버튼을 누르면 오늘로 돌아오고, 오늘에서 한 번 더 누르면 지금 잔고를 실제 금액으로 맞출 수 있습니다.
- **지난 내역 정리:** 지난 내역은 지워지지 않고 기록으로 남습니다. 달력은 지금 잔고에서 새로 시작합니다.
- **여러 기기:** Google로 로그인하면 폰과 PC에서 같은 내역을 봅니다. 로그인하지 않으면 그 기기에만 저장됩니다.

아이폰에서는 Safari로 열어 **공유 → 홈 화면에 추가**를 누르면 앱처럼 쓸 수 있습니다.

## 직접 실행하기

Node.js 22 이상이 필요합니다.

```bash
npm install
npm run dev      # http://localhost:3000
npm test
npm run lint     # 타입 검사
```

이대로도 로그인 없이 쓸 수 있습니다. 로그인과 동기화까지 쓰려면 다음을 준비합니다.

1. [Supabase](https://supabase.com) 프로젝트를 만들고 Google 로그인을 켭니다.
2. SQL Editor에서 [`docs/supabase.sql`](docs/supabase.sql)을 실행합니다. 내역을 저장할 표, 자기 내역만 볼 수 있게 하는 규칙, 카드 알림을 받는 기능, 탈퇴 기능이 만들어집니다.
3. `.env.example`을 `.env.local`로 복사하고 프로젝트 주소와 공개용(publishable) 열쇠를 넣습니다.

`main`에 올리면 Vercel이 자동으로 배포합니다. 카드 알림을 받는 `api/card.ts`는 Vercel에서만 돌아가고, `npm run dev`에서는 돌아가지 않습니다.

## 개인정보와 열쇠

이 저장소는 공개입니다.

- 실제 값은 `.env.local`이나 Vercel 환경 변수에만 넣습니다. `.env.local`은 git에 올라가지 않습니다.
- `VITE_`로 시작하는 값은 브라우저에 공개됩니다. Supabase의 비밀(secret, service_role) 열쇠는 절대 넣지 마세요.
- `npm test`가 이메일 주소와 열쇠가 파일에 섞였는지 검사합니다. 올리기 전에 실행하세요.
- 문의를 남길 때 실제 금액, 이메일, 카드 알림이 보이는 화면은 올리지 마세요.

## 코드 구조

| 위치 | 내용 |
|---|---|
| `src/lib/ledger.ts` | 잔고 계산, 반복 내역, 정리, 병합 |
| `src/lib/sync.ts`, `useCloud.ts` | 로그인, 동기화, 탈퇴 |
| `src/lib/cards.ts`, `billing.ts` | 카드 알림 읽기, 취소와 할부, 결제일 계산 |
| `src/lib/bank.ts` | 은행 알림 읽기, 예정 내역과 맞추기 |
| `src/lib/inbox.ts`, `api/card.ts` | 단축어가 보낸 카드와 은행 알림 받기 |
| `src/lib/storage.ts` | 기기 저장, 자동 백업, 내보내기 |
| `src/components/` | 화면 |
| `src/glass/` | 뒤가 굴절되어 비치는 유리 |
| `public/privacy.html` | 개인정보 처리방침 |

React, TypeScript, Vite, Tailwind CSS, Supabase로 만들었습니다. 가져다 쓴 코드의 라이선스는 [`docs/third-party-licenses.md`](docs/third-party-licenses.md)에 있습니다.
