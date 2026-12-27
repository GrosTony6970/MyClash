-- 0360: a pass email is "sent" only when it was sent.
--
-- THE NEED. An organiser mails the entry passes, and some sends fail. A second press skipped those people:
-- "has a pass" was read as "was mailed", and the pass is written before its email goes. The only other
-- button gives everybody a new pass, which breaks the links already delivered.
--
-- WHAT CHANGES. `event_passes.mailed_at`: when the mail provider took the email of this pass. Null for a
-- pass its holder opened (`issued_via = 'self'`), and for one whose email failed. A pass issued again
-- starts at null. The passes mailed before this migration are read as delivered: a second email would
-- retire the link their holder has.
--
-- Security posture: no change. The table stays closed to the web roles (0176).

alter table public.event_passes add column mailed_at timestamptz;

comment on column public.event_passes.mailed_at is
  'When the mail provider took the email of this pass; null when it was not mailed, or its email failed (0360).';

update public.event_passes set mailed_at = issued_at where issued_via = 'email';
