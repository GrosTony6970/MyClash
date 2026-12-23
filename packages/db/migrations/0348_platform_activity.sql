-- 0348: is MyClash being used? Every figure of the ops dashboard's Activity page, in one call
-- (operator rulings 1606 to 1613, the ops dashboard's slice 6).
--
-- THE NEED. The page shows what happened in the last 12 weeks. The console's counts answer 0 when a
-- read fails, so a database that is down would read "nobody uses MyClash"; and week by week they
-- would take 84 requests. One function answers all of it or fails whole.
--
-- WHAT COUNTS. A week is 7 days that end at `p_now`, the last of the 12 being the newest; a date
-- after `p_now` counts nowhere, and one exactly 7 days old belongs to the older week. Test Events
-- count nowhere; club Events do. A Match counts when it is completed and holds an Exchange that is
-- not voided. An Exchange is dated by the server (`recorded_at`), not by the tablet's clock. A
-- Fighter counts once per Event, at the first Tournament an organiser entered them in: two
-- Tournaments are two registrations of one Fighter. An announcement still `queued` was not
-- delivered: a mail server that is down leaves it so, and only a person nobody can reach is `failed`.
--
-- WHAT A DEPLOY MAKES COUNTS NOWHERE (ruling 1613). A redeploy creates MyClash HQ, the sandbox's
-- demo organisation and their accounts: an empty platform would read "2 new organisations".
-- `made_by_deploy` marks those organisations; the scripts that make them set it
-- (`bootstrap-super-admin.mjs`, `create-demo-org.mjs`). Left out with them: every Event under them,
-- and each account that owns one, holds a platform role or holds an agent key. AI spending is the
-- one exception: a test Event's euros are real.
--
-- WHY PLPGSQL. Migrations run before GoTrue's first boot, and GoTrue makes `auth.sessions`. A `sql`
-- body is read when the function is made and would be refused; a `plpgsql` body is read when it runs.
--
-- WHO MAY CALL IT. The API only, through the service-role client, as 0217's `account_emails`: it
-- reads the `auth` schema with its owner's rights. It answers numbers and one date, no name or id.

alter table public.organizations
  add column if not exists made_by_deploy boolean not null default false;

comment on column public.organizations.made_by_deploy is
  'Made by a deploy script, not by a person: the ops dashboard''s Activity page leaves it out (0348).';

create or replace function public.platform_activity(p_now timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return (
    with
    organisations as (
      select o.id, o.created_at from public.organizations o where not o.made_by_deploy
    ),
    accounts as (
      select u.id, u.created_at, u.last_sign_in_at
        from auth.users u
       where not exists (select 1 from public.platform_roles r where r.user_id = u.id)
         and not exists (select 1 from public.agent_keys k where k.user_id = u.id)
         and not exists (
           select 1 from public.organizations o
            where o.made_by_deploy and o.created_by_user_id = u.id
         )
    ),
    events as (
      select e.id, e.created_at
        from public.events e
        join organisations o on o.id = e.organization_id
       where e.event_kind <> 'test'
    ),
    tournaments as (
      select t.id, t.created_at from public.tournaments t join events e on e.id = t.event_id
    ),
    bouts as (
      select m.id, m.status, m.ended_at
        from public.matches m
        join public.phases p on p.id = m.phase_id
        join tournaments t on t.id = p.tournament_id
    ),
    -- Every row of the seven series, with its date.
    marks as (
      select 'registrations' as series, min(r.created_at) as at
        from public.registrations r join tournaments t on t.id = r.tournament_id
       group by r.person_id
      union all
      select 'accounts', a.created_at from accounts a
      union all
      select 'organizations', o.created_at from organisations o
      union all
      select 'events', e.created_at from events e
      union all
      select 'tournaments', t.created_at from tournaments t
      union all
      select 'matches', b.ended_at
        from bouts b
       where b.status = 'completed'
         and exists (select 1 from public.exchanges x where x.match_id = b.id and not x.voided)
      union all
      select 'exchanges', x.recorded_at
        from public.exchanges x join bouts b on b.id = x.match_id
       where not x.voided
    ),
    -- 0 is the newest week, 11 the oldest; a later date is below 0, and only 0 to 11 are kept.
    -- Seconds, not days: a day is 23 or 25 hours twice a year.
    counted as (
      select m.series, floor(extract(epoch from p_now - m.at) / 604800)::integer as week,
             count(*) as n
        from marks m
       group by 1, 2
    ),
    weekly as (
      select s.series, jsonb_agg(coalesce(c.n, 0) order by w.week desc) as counts
        from unnest(array['registrations', 'accounts', 'organizations', 'events', 'tournaments',
                          'matches', 'exchanges']) as s (series)
       cross join generate_series(0, 11) as w (week)
        left join counted c on c.series = s.series and c.week = w.week
       group by s.series
    ),
    -- GoTrue moves `refreshed_at` (UTC, with no zone) each time an open session renews its one-hour
    -- token, and `last_sign_in_at` on a sign-in only.
    active as (
      select count(*) as n
        from accounts a
       where greatest(
               a.last_sign_in_at,
               (select max(s.refreshed_at) at time zone 'utc' from auth.sessions s where s.user_id = a.id)
             ) > p_now - interval '168 hours'
    ),
    recipients as (
      select count(*) as recipients,
             count(*) filter (where r.delivery_status <> 'delivered') as undelivered
        from public.event_broadcast_recipients r
        join public.event_broadcast_notifications b on b.id = r.broadcast_id
        join events e on e.id = b.event_id
       where r.created_at <= p_now and r.created_at > p_now - interval '168 hours'
    ),
    -- A failed call is not a call, and every sum keeps its cost (ruling 1166).
    ai_calls as (
      select 'platform' as payer, l.cost_eur, l.status, l.created_at as at
        from public.platform_ai_usage_log l
      union all
      select 'others', l.cost_eur, l.status, l.called_at from public.ai_usage_log l
      union all
      select 'others', l.cost_eur, l.status, l.created_at from public.fighter_ai_usage_log l
    ),
    ai as (
      select p.payer,
             jsonb_build_object(
               'costEur', coalesce(sum(c.cost_eur), 0),
               'calls', count(c.payer) filter (where c.status <> 'failed'),
               'failedCalls', count(c.payer) filter (where c.status = 'failed')
             ) as spent
        from unnest(array['platform', 'others']) as p (payer)
        left join ai_calls c
          on c.payer = p.payer and c.at <= p_now and c.at > p_now - interval '720 hours'
       group by p.payer
    )
    select jsonb_build_object(
      'since', (select min(u.created_at) from auth.users u),
      'weeks', (select jsonb_object_agg(w.series, w.counts) from weekly w),
      'activePeople', (select a.n from active a),
      'announcements', (
        select jsonb_build_object('recipients', r.recipients, 'undelivered', r.undelivered)
          from recipients r
      ),
      'ai', (select jsonb_object_agg(a.payer, a.spent) from ai a),
      'totals', jsonb_build_object(
        'organizations', (select count(*) from organisations),
        'events', (select count(*) from events),
        'tournaments', (select count(*) from tournaments),
        'accounts', (select count(*) from accounts),
        'fighters', (select count(*) from public.global_persons g where g.is_fighter)
      )
    )
  );
end;
$$;

revoke all on function public.platform_activity(timestamptz) from public;
revoke execute on function public.platform_activity(timestamptz) from anon, authenticated;
grant execute on function public.platform_activity(timestamptz) to service_role;

-- PostgREST serves a function it knows of: without a reload a deploy over a running stack
-- answers "function not found" until its next restart.
notify pgrst, 'reload schema';
