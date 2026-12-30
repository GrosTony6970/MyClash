-- 0375: the clean hits of a Tournament, by the name of their target too (ruling 2051).
--
-- A club ruleset scores Head 3 and Neck 3. The statistics page said "3 pt: 40%", and nobody could
-- read which of the two was hit. `exchanges` holds the target's name since 0374.
--
-- `tournament_target_value_stats` answers one row per Fighter, point value AND target, where it
-- answered one per Fighter and point value. Its readers add the rows up
-- (`aggregateTargetValues`), so the figures by point value do not move. A hit with no name has a
-- null target. The rest of the body is 0361's, word for word.
--
-- The answer has a column more, which `create or replace` refuses: the function is dropped first.
-- Nothing in the database depends on it; the API calls it by name.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- LANGUAGE sql STABLE, SECURITY INVOKER, as before. A drop takes the grants with it, and the
-- Supabase image grants EXECUTE to anon and authenticated BY NAME on every new function (0184): they
-- are revoked by name, so the function stays the service role's alone. No table, no row is written.

drop function if exists public.tournament_target_value_stats(uuid);

create function public.tournament_target_value_stats(p_tournament_id uuid)
returns table (
  registration_id uuid,
  person_id       uuid,
  given_name      text,
  family_name     text,
  club_name       text,
  point_value     integer,
  target          text,
  clean_hits      bigint
)
language sql stable
as $$
  with exchange_data as (
    select
      e.type,
      e.first_strike_value,
      e.first_strike_target,
      case
        when e.first_striker_color = 'red'  then m.red_registration_id
        when e.first_striker_color = 'blue' then m.blue_registration_id
      end as attacker_reg_id
    from exchanges e
    join matches m  on m.id  = e.match_id
    join phases  ph on ph.id = m.phase_id
    where ph.tournament_id = p_tournament_id
      and e.voided = false
      -- A voided bout never took place: neither did its exchanges.
      and m.status <> 'voided'
  ),
  per_reg_target as (
    select
      attacker_reg_id     as reg_id,
      first_strike_value  as point_value,
      first_strike_target as target,
      count(*)            as clean_hits
    from exchange_data
    where type = 'clean'
      and attacker_reg_id    is not null
      and first_strike_value is not null
    group by attacker_reg_id, first_strike_value, first_strike_target
  )
  select
    prt.reg_id          as registration_id,
    r.person_id,
    p.given_name::text  as given_name,   -- ::text guards varchar→text structure mismatch
    p.family_name::text as family_name,
    c.name::text        as club_name,
    prt.point_value,
    prt.target,
    prt.clean_hits
  from per_reg_target prt
  join registrations r on r.id = prt.reg_id
  join persons       p on p.id = r.person_id
  left join clubs    c on c.id = p.club_id
  order by prt.point_value asc, prt.clean_hits desc;
$$;

revoke all on function public.tournament_target_value_stats(uuid)
  from public;
revoke execute on function public.tournament_target_value_stats(uuid)
  from anon, authenticated;
grant execute on function public.tournament_target_value_stats(uuid)
  to service_role;
