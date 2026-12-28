-- 0367: a League remembers when it last counted each of its Tournaments.
--
-- THE STORIES. Marie links two Tournaments to her League. Neither is decided yet. She presses
-- "Recompute": it runs, finds nothing to count, and writes no row. The badge still said "Never computed",
-- since it read the date off the newest row of `league_rankings`, and there is none.
-- And: a League links the Longsword of Event A and the Rapier of Event B, finished and never counted.
-- Event A completes, and the API counts the Longsword alone. The ranking is new, so the badge said "Up to
-- date", with the Rapier's points missing.
--
-- WHAT CHANGES. One nullable column on the LINK. A recompute (the League admin's button, or an Event that
-- completes) dates the links it counted, whatever they gave, with the moment it began: a bout corrected
-- while it ran then reads as changed since. A link with no date was never counted.
--
-- THE ROWS THERE ARE. A stored result says when its Tournament was scored for this League, so a link that
-- has results takes that date. A link without any may have been counted and given nothing, or never been
-- counted: nothing tells which, so it stays without a date. The badge then asks for a recompute too many,
-- never for one too few.
--
-- No grant and no rule: `league_tournament_links` has RLS on and no read rule (0274), and the two web roles
-- lost their writes in 0216. No web role reads the new column.

alter table public.league_tournament_links
  add column if not exists computed_at timestamptz null;

update public.league_tournament_links l
   set computed_at = r.scored_at
  from (
    select league_id, tournament_id, max(computed_at) as scored_at
      from public.league_tournament_results
     group by league_id, tournament_id
  ) r
 where l.league_id = r.league_id
   and l.tournament_id = r.tournament_id
   and l.status = 'approved'
   and l.computed_at is null;
