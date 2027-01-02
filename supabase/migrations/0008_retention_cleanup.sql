-- SundayQuiz — 0008 — automatic deletion of old games.
--
-- Every quiz.games row is deleted 30 days after its last activity, whether it
-- belongs to a signed-in host (host_user_id) or is anonymous. No exceptions.
--
-- Last activity = the latest of the game's created/started/ended time, the last
-- player join, the last mark created or resolved (bingo), the last answer and
-- the last question opened (quiz). greatest() ignores NULLs.
--
-- Everything under a game goes with it through the ON DELETE CASCADE foreign
-- keys from 0001/0004: players, boards, marks, quiz_state, answers and
-- game-local statement/question sets (with their statements/questions).
-- Library sets (game_id null) are not touched.
--
-- Idempotent. The owner runs this by hand in the Supabase SQL editor.

create or replace function quiz.cleanup_old_games()
returns integer
language plpgsql
security definer
set search_path = quiz, pg_temp
as $$
declare
  removed integer;
begin
  delete from quiz.games g
   where greatest(
           g.created_at,
           g.started_at,
           g.ended_at,
           (select max(p.joined_at) from quiz.players p where p.game_id = g.id),
           (select max(m.created_at) from quiz.marks m where m.game_id = g.id),
           (select max(m.resolved_at) from quiz.marks m where m.game_id = g.id),
           (select max(a.answered_at) from quiz.answers a where a.game_id = g.id),
           (select max(s.question_started_at) from quiz.quiz_state s where s.game_id = g.id)
         ) < now() - interval '30 days';
  get diagnostics removed = row_count;
  return removed;
end;
$$;

-- Only the cron job (running as the owner) may call this; anon/authenticated
-- have usage on the schema, so the default PUBLIC grant must go.
revoke execute on function quiz.cleanup_old_games() from public, anon, authenticated;

-- Daily at 04:10 UTC. Job names are shared across the whole database. Skipped
-- where pg_cron is not available (the plain-Postgres test harness).
do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron not available — cleanup-quiz-old-games not scheduled';
    return;
  end if;

  create extension if not exists pg_cron;

  perform cron.unschedule(jobid) from cron.job where jobname = 'cleanup-quiz-old-games';
  perform cron.schedule(
    'cleanup-quiz-old-games',
    '10 4 * * *',
    $job$select quiz.cleanup_old_games()$job$
  );
end $$;
