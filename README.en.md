<img src="public/icon.svg" width="96" alt="">

# R1CH

**How much money will you have left on the 25th of next month?**

R1CH is a calendar of your future bank balance. Enter your salary, card bills and rent once, and every day shows what will be left.

**[Try it](https://i-spend-a-lot.vercel.app)** · Free · No install or sign-up needed · [한국어](README.md)

> The app itself is in Korean and uses Korean won for now.

<p>
  <img src="docs/calendar.png" width="32%" alt="Calendar with income, spending and the remaining balance on each day">
  <img src="docs/cards.png" width="32%" alt="Next bill and purchases for each credit card">
  <img src="docs/day.png" width="32%" alt="One day of deposits and withdrawals received from bank notifications">
</p>

<sub>All names and amounts in the screenshots are made up.</sub>

## Not another expense tracker

Expense trackers record money you have already spent. R1CH shows **what you will have left**.

- **See trouble coming.** Every day carries its projected balance, so you know before a bill lands.
- **Ask "what if I buy this?"** Switch any entry off or on and every later balance is recalculated.
- **Card spending lands on the bill date.** See when today's purchase will leave your account, including instalments and refunds.

## Fills itself in from notifications

On iPhone (iOS 27 or later), a Shortcut can pass bank and card app notifications to R1CH. It never needs your bank password or certificate.

| | Supported | Added to the calendar |
|---|---|---|
| **Cards** | Hyundai, Hana and Woori Card | As one total on the bill date |
| **Banks** | KB Kookmin Bank, Toss Bank | On the day of the deposit or withdrawal |

When an expected payment such as your salary arrives, R1CH merges the two so it is not counted twice.

## Where your data lives

- **Without signing in,** your entries stay on your device.
- **With Google sign-in,** they sync across devices. The database only opens each account's own rows, so other users cannot see them.
- **Notifications** are stored only after card numbers, account numbers and the owner names we can recognise are removed.
- There are no ads or tracking. You can export or delete everything at any time.

The [privacy policy](https://i-spend-a-lot.vercel.app/privacy.html) (Korean, with an English summary) also says what the operator can technically access.

R1CH stands for **R**ecursive **I**ntelligence for **C**ash **H**euristics. It is a grand name for addition and subtraction.

## Run it yourself

You need Node.js 22 or later.

```bash
npm install
npm run dev      # http://localhost:3000
npm test
```

This works without an account. For sign-in and sync, create a [Supabase](https://supabase.com) project with Google sign-in, run [`docs/supabase.sql`](docs/supabase.sql), then copy `.env.example` to `.env.local` and fill in the project URL and publishable key. Never put a secret or `service_role` key in a `VITE_` variable. Notifications are handled by `api/card.ts`, which runs on Vercel.

Built with React, TypeScript, Vite, Tailwind CSS and Supabase.
