-- 0358: one short text for the big screen (rulings 1825, 1835, 1842).
--
-- THE NEED. Before a final, the big screen presents each Fighter alone, with one short text under the
-- name. The Fighter writes it once, in the profile. An organiser can replace it or hide it for their
-- Event, and never writes the profile.
--
-- WHAT CHANGES.
--   - `global_persons.presentation_text`: the Fighter's own, for every Event.
--   - `persons.presentation_text`: the Event's own, which the TV shows instead of the profile's.
--   - `persons.presentation_text_hidden`: the TV shows no text for this Person. The Event's text stays
--     stored under it, so the organiser finds it again.
--   - `merge_fighters`: 0299's body, and one line more: the profile that is kept keeps its text, or takes
--     the other's when it has none, as its bio.
--
-- NO TEXT IS NULL, never '': the CHECK asks for one character at least. No line break: the text is one line
-- of typing. The API trims, refuses U+2028 and U+2029 too, and counts at least as many characters as
-- `char_length` does (`presentationTextOf`, `@myclash/types/presentation`).
--
-- NOT PUBLIC in a list or on a page (1842). Neither table has a read rule for a web role: the API reads
-- both columns, and its public reads name theirs.
--
-- ERASURE nulls both columns (`erasure-redaction.ts`), and the audit log's copies of them.
--
-- Security posture: no table and no rule. The function as 0299: invoker rights, search_path pinned, service
-- role only, the public roles revoked by name.

alter table public.global_persons
  add column presentation_text text
    constraint global_persons_presentation_text_fits
      check (char_length(presentation_text) between 1 and 80 and presentation_text !~ '[\n\r]');

comment on column public.global_persons.presentation_text is
  'The Fighter''s own short text for the big screen, shown before a final; null: none (ruling 1825).';

alter table public.persons
  add column presentation_text text
    constraint persons_presentation_text_fits
      check (char_length(presentation_text) between 1 and 80 and presentation_text !~ '[\n\r]'),
  add column presentation_text_hidden boolean not null default false;

comment on column public.persons.presentation_text is
  'The organiser''s text for this Event, over the profile''s; null: the profile''s is read (ruling 1825).';
comment on column public.persons.presentation_text_hidden is
  'The big screen shows no text for this Person at this Event, whatever the two texts are (ruling 1825).';

create or replace function public.merge_fighters(
  p_source_id         uuid,
  p_target_id         uuid,
  p_actor_user_id     uuid,
  p_reason            text,
  p_source_snapshot   jsonb,
  p_target_snapshot   jsonb
)
returns jsonb
language plpgsql
volatile
set search_path = public, pg_catalog
as $$
declare
  v_source         public.global_persons;
  v_target         public.global_persons;
  v_claim          uuid;
  v_followers      uuid[];
  v_person_ids     uuid[];
  v_instructor_ids uuid[];
  v_moved          jsonb;
  v_spar_asker     uuid[];
  v_spar_receiver  uuid[];
  v_block_blocker  uuid[];
  v_block_blocked  uuid[];
  v_spar_notes     uuid[];
  v_spar_thanks    uuid[];
  v_spar_reviews   uuid[];
  v_fav_owner      uuid[];
  v_fav_target     uuid[];
begin
  if p_source_id = p_target_id then
    raise exception 'Source and target fighters must be different' using errcode = 'P0001';
  end if;
  if p_source_snapshot ->> 'id' is distinct from p_source_id::text
     or p_target_snapshot ->> 'id' is distinct from p_target_id::text then
    raise exception 'merge_fighters: a snapshot is not the profile it names' using errcode = 'P0004';
  end if;

  perform 1 from public.global_persons
   where id in (p_source_id, p_target_id)
   order by id for update;

  select * into v_source from public.global_persons where id = p_source_id;
  if not found then
    raise exception 'source fighter % not found', p_source_id using errcode = 'P0002';
  end if;
  select * into v_target from public.global_persons where id = p_target_id;
  if not found then
    raise exception 'target fighter % not found', p_target_id using errcode = 'P0002';
  end if;
  if v_source.merged_into_id is not null then
    raise exception 'Source fighter is already merged into another profile' using errcode = 'P0001';
  end if;
  -- An erased one too (0299): its page is closed, and so is what would move onto it.
  if v_target.merged_into_id is not null or v_target.deleted_at is not null
     or v_target.account_deleted_at is not null then
    raise exception 'Target fighter cannot be a merged/deleted profile' using errcode = 'P0001';
  end if;

  with moved as (
    update public.directory_follows f
       set followed_global_person_id = p_target_id
     where f.followed_global_person_id = p_source_id
       and not exists (
         select 1 from public.directory_follows t
          where t.followed_global_person_id = p_target_id
            and t.follower_user_id = f.follower_user_id)
    returning f.follower_user_id
  )
  select coalesce(array_agg(follower_user_id order by follower_user_id), '{}') into v_followers
    from moved;

  -- Registrations follow persons.global_person_id: moving the people moves them.
  with moved as (
    update public.persons
       set global_person_id = p_target_id
     where global_person_id = p_source_id
    returning id
  )
  select coalesce(array_agg(id order by id), '{}') into v_person_ids from moved;

  with moved as (
    update public.workshop_instructors w
       set global_person_id = p_target_id
     where w.global_person_id = p_source_id
       and not exists (
         select 1 from public.workshop_instructors t
          where t.workshop_id = w.workshop_id
            and t.global_person_id = p_target_id)
    returning w.id
  )
  select coalesce(array_agg(id order by id), '{}') into v_instructor_ids from moved;

  -- FightBook (0263): requests both ways, except one between the two profiles (no self-spar) and
  -- a waiting one that would double the survivor's waiting request to or from the same fighter.
  with moved as (
    update public.spar_requests r
       set asker_global_person_id = p_target_id
     where r.asker_global_person_id = p_source_id
       and r.receiver_global_person_id <> p_target_id
       and not (r.status = 'pending' and exists (
         select 1 from public.spar_requests t
          where t.asker_global_person_id = p_target_id
            and t.receiver_global_person_id = r.receiver_global_person_id
            and t.status = 'pending'))
    returning r.id
  )
  select coalesce(array_agg(id order by id), '{}') into v_spar_asker from moved;

  with moved as (
    update public.spar_requests r
       set receiver_global_person_id = p_target_id
     where r.receiver_global_person_id = p_source_id
       and r.asker_global_person_id <> p_target_id
       and not (r.status = 'pending' and exists (
         select 1 from public.spar_requests t
          where t.receiver_global_person_id = p_target_id
            and t.asker_global_person_id = r.asker_global_person_id
            and t.status = 'pending'))
    returning r.id
  )
  select coalesce(array_agg(id order by id), '{}') into v_spar_receiver from moved;

  -- Blocks both ways, so a merge never drops one; the same two exceptions.
  with moved as (
    update public.fightbook_blocks b
       set blocker_global_person_id = p_target_id
     where b.blocker_global_person_id = p_source_id
       and b.blocked_global_person_id <> p_target_id
       and not exists (
         select 1 from public.fightbook_blocks t
          where t.blocker_global_person_id = p_target_id
            and t.blocked_global_person_id = b.blocked_global_person_id)
    returning b.id
  )
  select coalesce(array_agg(id order by id), '{}') into v_block_blocker from moved;

  with moved as (
    update public.fightbook_blocks b
       set blocked_global_person_id = p_target_id
     where b.blocked_global_person_id = p_source_id
       and b.blocker_global_person_id <> p_target_id
       and not exists (
         select 1 from public.fightbook_blocks t
          where t.blocked_global_person_id = p_target_id
            and t.blocker_global_person_id = b.blocker_global_person_id)
    returning b.id
  )
  select coalesce(array_agg(id order by id), '{}') into v_block_blocked from moved;

  -- A block now held by or against the survivor ends what waits between the pair, as
  -- fightbook_block does (0264): the blocked side's request a no, the blocker's own withdrawn.
  update public.spar_requests r
     set status = 'not_this_time'
   where r.status = 'pending'
     and p_target_id in (r.asker_global_person_id, r.receiver_global_person_id)
     and exists (
       select 1 from public.fightbook_blocks b
        where b.blocker_global_person_id = r.receiver_global_person_id
          and b.blocked_global_person_id = r.asker_global_person_id);
  update public.spar_requests r
     set status = 'withdrawn'
   where r.status = 'pending'
     and p_target_id in (r.asker_global_person_id, r.receiver_global_person_id)
     and exists (
       select 1 from public.fightbook_blocks b
        where b.blocker_global_person_id = r.asker_global_person_id
          and b.blocked_global_person_id = r.receiver_global_person_id);

  with moved as (
    update public.spar_private_notes n
       set author_global_person_id = p_target_id
     where n.author_global_person_id = p_source_id
       and not exists (
         select 1 from public.spar_private_notes t
          where t.spar_request_id = n.spar_request_id
            and t.author_global_person_id = p_target_id)
    returning n.id
  )
  select coalesce(array_agg(id order by id), '{}') into v_spar_notes from moved;

  -- After the spar (0267): a thank-you and an anonymous review move with their fighter, author
  -- or subject, except one written on a spar between the two profiles: that request stays, and
  -- so does what was written on it (moved, its writer would review themselves).
  with moved as (
    update public.spar_thanks t
       set author_global_person_id  = case when t.author_global_person_id = p_source_id
                                           then p_target_id else t.author_global_person_id end,
           subject_global_person_id = case when t.subject_global_person_id = p_source_id
                                           then p_target_id else t.subject_global_person_id end
     where p_source_id in (t.author_global_person_id, t.subject_global_person_id)
       and p_target_id not in (t.author_global_person_id, t.subject_global_person_id)
    returning t.id
  )
  select coalesce(array_agg(id order by id), '{}') into v_spar_thanks from moved;

  with moved as (
    update public.spar_anonymous_reviews a
       set author_global_person_id  = case when a.author_global_person_id = p_source_id
                                           then p_target_id else a.author_global_person_id end,
           subject_global_person_id = case when a.subject_global_person_id = p_source_id
                                           then p_target_id else a.subject_global_person_id end
     where p_source_id in (a.author_global_person_id, a.subject_global_person_id)
       and p_target_id not in (a.author_global_person_id, a.subject_global_person_id)
    returning a.id
  )
  select coalesce(array_agg(id order by id), '{}') into v_spar_reviews from moved;

  -- Favourites both ways, except one between the two profiles (it would favourite itself) and
  -- one that would double a favourite the survivor already holds: those stay on the merged one.
  with moved as (
    update public.fightbook_favourites f
       set owner_global_person_id = p_target_id
     where f.owner_global_person_id = p_source_id
       and f.favourite_global_person_id <> p_target_id
       and not exists (
         select 1 from public.fightbook_favourites t
          where t.owner_global_person_id = p_target_id
            and t.favourite_global_person_id = f.favourite_global_person_id)
    returning f.id
  )
  select coalesce(array_agg(id order by id), '{}') into v_fav_owner from moved;

  with moved as (
    update public.fightbook_favourites f
       set favourite_global_person_id = p_target_id
     where f.favourite_global_person_id = p_source_id
       and f.owner_global_person_id <> p_target_id
       and not exists (
         select 1 from public.fightbook_favourites t
          where t.favourite_global_person_id = p_target_id
            and t.owner_global_person_id = f.owner_global_person_id)
    returning f.id
  )
  select coalesce(array_agg(id order by id), '{}') into v_fav_target from moved;

  if v_source.claimed_by_user_id is not null and v_target.claimed_by_user_id is null then
    v_claim := v_source.claimed_by_user_id;
  end if;

  -- The source first: it releases the account link before the target takes it.
  update public.global_persons
     set merged_into_id     = p_target_id,
         merged_at          = now(),
         merge_reverted_at  = null,
         deleted_at         = now(),
         updated_at         = now(),
         claimed_by_user_id = case when v_claim is null then claimed_by_user_id end
   where id = p_source_id;

  update public.global_persons
     set photo_url       = case when coalesce(v_target.photo_url, '') = ''
                                 and coalesce(v_source.photo_url, '') <> ''
                                then v_source.photo_url else photo_url end,
         hema_ratings_id = case when coalesce(v_target.hema_ratings_id, '') = ''
                                 and coalesce(v_source.hema_ratings_id, '') <> ''
                                then v_source.hema_ratings_id else hema_ratings_id end,
         bio             = case when coalesce(v_target.bio, '') = ''
                                 and coalesce(v_source.bio, '') <> ''
                                then v_source.bio else bio end,
         presentation_text = coalesce(v_target.presentation_text, v_source.presentation_text),
         country_code    = case when coalesce(v_target.country_code, '') = ''
                                 and coalesce(v_source.country_code, '') <> ''
                                then v_source.country_code else country_code end,
         gender_category = case when coalesce(v_target.gender_category, '') = ''
                                 and coalesce(v_source.gender_category, '') <> ''
                                then v_source.gender_category else gender_category end,
         hide_workshops_publicly = v_target.hide_workshops_publicly
                                   or v_source.hide_workshops_publicly,
         allow_being_followed    = v_target.allow_being_followed
                                   and v_source.allow_being_followed,
         fightbook_enabled       = v_target.fightbook_enabled
                                   and v_source.fightbook_enabled,
         fightbook_show_stars    = v_target.fightbook_show_stars
                                   and v_source.fightbook_show_stars,
         claimed_by_user_id      = coalesce(v_claim, claimed_by_user_id),
         updated_at              = now()
   where id = p_target_id;

  -- The daily limit (0271): the survivor keeps the stricter one, as the switches above. The
  -- merged profile's own row stays where nothing reads it; nothing moved, so no record key.
  insert into public.fightbook_daily_limits as d (global_person_id, daily_limit)
  select p_target_id, l.daily_limit
    from public.fightbook_daily_limits l
   where l.global_person_id = p_source_id
  on conflict (global_person_id) do update
     set daily_limit = least(d.daily_limit, excluded.daily_limit),
         updated_at  = now();

  v_moved := jsonb_build_object(
    'personIds', to_jsonb(v_person_ids),
    'workshopInstructorIds', to_jsonb(v_instructor_ids),
    'directoryFollowerUserIds', to_jsonb(v_followers),
    'sparRequestAskerIds', to_jsonb(v_spar_asker),
    'sparRequestReceiverIds', to_jsonb(v_spar_receiver),
    'blockBlockerIds', to_jsonb(v_block_blocker),
    'blockBlockedIds', to_jsonb(v_block_blocked),
    'sparNoteIds', to_jsonb(v_spar_notes),
    'sparThanksIds', to_jsonb(v_spar_thanks),
    'sparAnonymousReviewIds', to_jsonb(v_spar_reviews),
    'favouriteOwnerIds', to_jsonb(v_fav_owner),
    'favouriteTargetIds', to_jsonb(v_fav_target)
  );
  if v_claim is not null then
    v_moved := v_moved || jsonb_build_object('claimUserId', v_claim);
  end if;

  insert into public.audit_log (actor_user_id, action, entity_type, entity_id, payload_json)
  values (
    p_actor_user_id,
    'fighter.merge',
    'fighter',
    p_source_id::text,
    jsonb_build_object(
      'source', p_source_snapshot,
      'target', p_target_snapshot,
      'moved', v_moved,
      'reason', p_reason
    )
  );

  return jsonb_build_object(
    'persons', cardinality(v_person_ids),
    'workshopInstructors', cardinality(v_instructor_ids)
  );
end;
$$;

revoke all on function public.merge_fighters(uuid, uuid, uuid, text, jsonb, jsonb) from public;

-- Named explicitly: the image grants EXECUTE to these two by name (0184).
revoke execute on function public.merge_fighters(uuid, uuid, uuid, text, jsonb, jsonb)
  from anon, authenticated;

grant execute on function public.merge_fighters(uuid, uuid, uuid, text, jsonb, jsonb) to service_role;

notify pgrst, 'reload schema';

notify pgrst, 'reload schema';
