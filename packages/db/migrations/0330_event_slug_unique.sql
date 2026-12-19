-- 0330: an Event's web address is unique across MyClash, not only inside one club (ruling 1052).
--
-- Lyon's club makes an Event at "open-2027". Paris's club already has one there. 0001 allowed it,
-- because its UNIQUE(organization_id, slug) looked inside one club only. But the public page, the
-- staff sign-in and Claude find an Event by its address alone: they found two, and both Events'
-- public pages broke with a server error.
--
-- WHAT CHANGES. A unique index on `events(slug)`. The API checks first and answers a taken address
-- with a 409 and a free suggestion (`event_slug_taken`); this index refuses the race the check
-- cannot see, and the API answers that 23505 with the same 409. The per-club constraint goes: the
-- new index holds everything it held. A plain index on `organization_id` takes over its other job,
-- the club's list of Events (the old constraint's index began with that column).
--
-- DUPLICATES FAIL THE MIGRATION. Two Events that share an address make CREATE UNIQUE INDEX fail,
-- and the whole migration with it (one transaction): nothing is renamed behind anybody's back.
-- Before deploying, the operator runs this read-only query on production. No row: deploy. Rows: an
-- organiser renames one of each pair first (the Event's settings), then deploy.
--
--   SELECT e.slug,
--          count(*) AS events,
--          string_agg(o.slug || ' / ' || e.name || ' (' || e.status || ')', '; '
--                     ORDER BY e.created_at) AS which
--     FROM events e
--     JOIN organizations o ON o.id = e.organization_id
--    GROUP BY e.slug
--   HAVING count(*) > 1
--    ORDER BY e.slug;
--
-- WHAT DOES NOT CHANGE. RLS and its rules on `events`; no column; no other table.

CREATE UNIQUE INDEX IF NOT EXISTS events_slug_key ON events (slug);

-- No IF EXISTS: a wrong name must fail the replay, not leave the per-club constraint beside the
-- new index.
ALTER TABLE events DROP CONSTRAINT events_organization_id_slug_key;

CREATE INDEX IF NOT EXISTS events_organization_id_idx ON events (organization_id);
