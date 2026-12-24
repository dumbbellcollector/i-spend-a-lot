<img src="public/icon.svg" width="96" alt="">

# R1CH

**다음 달 25일, 통장에 얼마가 남아 있을까요?**

R1CH는 앞으로의 잔고를 달력에 보여줍니다. 월급, 카드값, 월세를 한 번 넣어 두면 날마다 남을 돈이 계산됩니다.

**[지금 써 보기](https://i-spend-a-lot.vercel.app)** · 무료 · 설치와 가입 없이 바로 사용 · [English](README.en.md)

<p>
  <img src="docs/calendar.png" width="32%" alt="날짜마다 수입과 지출, 남을 돈이 적힌 달력">
  <img src="docs/cards.png" width="32%" alt="카드별로 다음에 나갈 금액과 쓴 내역">
  <img src="docs/day.png" width="32%" alt="은행 알림으로 들어온 하루의 입출금">
</p>

<sub>화면의 이름과 금액은 모두 지어낸 것입니다.</sub>

## 가계부와 다른 점

가계부는 이미 쓴 돈을 적습니다. R1CH는 **앞으로 남을 돈**을 보여줍니다.

- **이번 달 카드값이 나가도 괜찮을지** 미리 압니다. 날마다 예상 잔고가 적혀 있습니다.
- **이걸 사면 어떻게 될지** 바로 봅니다. 내역을 끄고 켜면 그 뒤의 잔고가 모두 다시 계산됩니다.
- **카드로 쓴 돈은 결제일에 모입니다.** 오늘 긁은 돈이 언제, 얼마로 빠져나가는지 보입니다. 할부와 취소도 계산합니다.

## 알림으로 자동 입력

아이폰(iOS 27 이상)에서는 단축어로 앱 알림을 받아 저절로 채울 수 있습니다. 은행이나 카드사의 비밀번호, 인증서는 필요 없습니다.

| | 지원 | 달력에 들어가는 때 |
|---|---|---|
| **카드** | 현대카드, 하나카드, 우리카드 | 결제일에 합쳐서 |
| **은행** | 국민은행, 토스뱅크 | 입금, 출금한 날 바로 |

예정해 둔 월급이 실제로 들어오면 하나로 합쳐서 두 번 계산하지 않습니다. 알림이 빠졌을 때는 쓴 금액이나 잔고를 직접 맞추면 됩니다. 만드는 순서는 앱 안에 있습니다.

## 내 돈 정보는 어디에 있나요

- **로그인하지 않으면** 내역이 내 기기에만 있습니다.
- **Google로 로그인하면** 폰과 PC에서 같은 내역을 봅니다. 데이터베이스가 계정마다 자기 내역만 열어 주어서 다른 이용자는 볼 수 없습니다.
- **알림을 받을 때** 카드번호와 계좌번호, 알아볼 수 있는 본인 이름을 지우고 저장합니다.
- 광고와 방문 추적이 없습니다. 언제든 내역을 내보내거나 탈퇴해서 지울 수 있습니다.

운영자가 기술적으로 볼 수 있는 범위까지 [개인정보 처리방침](https://i-spend-a-lot.vercel.app/privacy.html)에 적어 두었습니다.

## 시작하기

1. [앱을 열고](https://i-spend-a-lot.vercel.app) 지금 통장 잔고를 넣습니다.
2. **반복** 탭에 월급과 월세를, **카드** 탭에 쓰는 카드를 넣습니다.
3. 달력을 내려 보면서 돈이 모자라는 날이 있는지 봅니다.

아이폰은 Safari에서 **공유 → 홈 화면에 추가**를 누르면 앱처럼 쓸 수 있습니다.

R1CH는 **R**ecursive **I**ntelligence for **C**ash **H**euristics의 줄임말입니다. 거창하지만 하는 일은 덧셈과 뺄셈입니다.

---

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
2. SQL Editor에서 [`docs/supabase.sql`](docs/supabase.sql)을 실행합니다. 내역을 저장할 표, 자기 내역만 볼 수 있게 하는 규칙, 카드와 은행 알림을 받는 기능, 탈퇴 기능이 만들어집니다.
3. `.env.example`을 `.env.local`로 복사하고 프로젝트 주소와 공개용(publishable) 열쇠를 넣습니다.

`main`에 올리면 Vercel이 자동으로 배포합니다. 카드와 은행 알림을 받는 `api/card.ts`는 Vercel에서만 돌아가고, `npm run dev`에서는 돌아가지 않습니다.

## 코드를 올릴 때 주의할 점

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
