# R1CH

**R**ecursive **I**ntelligence for **C**ash **H**euristics

월급, 카드값, 월세처럼 앞으로 오갈 돈을 달력에 적어 두고 날짜별 예상 잔고를 보는 앱입니다.

https://i-spend-a-lot.vercel.app

- 날짜마다 수입(파랑), 지출(빨강), 그날의 예상 잔고를 보여줍니다.
- 반복 내역은 한 번만 넣으면 되고, 특정 달의 금액만 따로 고칠 수 있습니다.
- **오늘** 버튼을 누르면 오늘로 돌아오고, 오늘에서 한 번 더 누르면 지금 잔고만 실제 금액으로 고칠 수 있습니다.
- **지난 내역 정리**는 아무것도 지우지 않습니다. 오늘까지의 내역을 흐린 기록으로 남기고 지금 잔고에서 다시 시작합니다.
- Google로 로그인하면 폰과 PC에서 같은 내역을 봅니다.

## 개발

```bash
npm install
cp .env.example .env.local   # Supabase 값을 채운다
npm run dev
npm test
```

동기화를 쓰려면 Supabase SQL Editor에서 [`docs/supabase.sql`](docs/supabase.sql)을 한 번 실행합니다.
`main`에 올리면 Vercel이 자동으로 배포합니다.

| 위치 | 내용 |
|---|---|
| `src/lib/ledger.ts` | 잔고 계산, 반복 내역, 정리, 병합 |
| `src/lib/sync.ts`, `useCloud.ts` | Google 로그인과 동기화 |
| `src/components/` | 화면 |
| `src/glass/` | 뒤가 굴절되어 비치는 유리 |

가져다 쓴 코드의 라이선스는 [`docs/third-party-licenses.md`](docs/third-party-licenses.md)에 있습니다.
