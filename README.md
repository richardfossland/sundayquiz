# SundayQuiz

Live, social game platform for classrooms and church gatherings — first module:
**bli-kjent-bingo** (peer-verified human bingo). Part of the Sunday Suite.
Live at **https://quiz.sundaysuite.app**.

- Spec: `docs/SPEC.md` (source of truth for product behaviour)
- Stack: Next.js (App Router) + Supabase (shared project, dedicated `quiz`
  schema) + Cloudflare Worker via OpenNext
- Identity: 6-digit PIN + display name + resume codes (no accounts)
- All writes go through API routes with the service role; the mark/verify/win
  logic is atomic plpgsql (`supabase/migrations/0002_mark_rpcs.sql`)

## Develop

```bash
npm install
npm run dev          # needs .env.local (see .env.example)
npm run check        # tsc + eslint + vitest
BASE=http://localhost:3000 node scripts/smoke.mjs
```

## Provision (one-time, shared Supabase project)

```bash
SUPABASE_ACCESS_TOKEN=sbp_xxx node scripts/provision-shared.mjs
# applies migrations into the `quiz` schema + exposes it to PostgREST,
# then writes .env.local. Revoke the token afterwards.
```

## Data retention

Every game is deleted 30 days after its last activity (created, started, ended,
player joined, mark made or answered, question opened or answered), including
games owned by a signed-in host. Players, boards, marks, quiz state, answers and
the game's own custom statement/question sets go with it. Library sets stay.

`quiz.cleanup_old_games()` does this, run daily at 04:10 UTC by the pg_cron job
`cleanup-quiz-old-games`. Both come from
`supabase/migrations/0008_retention_cleanup.sql`, which the owner applies by
hand in the Supabase SQL editor.

## Deploy

```bash
npx opennextjs-cloudflare build
npx opennextjs-cloudflare deploy           # → quiz.sundaysuite.app
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY   # first deploy only
```
