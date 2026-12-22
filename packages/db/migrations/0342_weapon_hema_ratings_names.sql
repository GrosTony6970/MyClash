-- 0342: each weapon of the catalogue holds the names HEMA Ratings writes it by.
--
-- A Tournament of "Sword & Buckler" is drawn by rating. HEMA Ratings heads those ratings "Sword and
-- Buckler", the two words were compared as they are, and every Fighter was drawn as unrated.
--
-- WHAT CHANGES. One column, every HEMA Ratings spelling of the weapon. One weapon can have several: a
-- rating row is headed "Sidesword", and a bout's Division says "Mixed Steel Single Sidesword". The
-- weapon's own name always counts too, so an empty list loses nothing. A super admin edits the list
-- on the Weapons page (`weapons-admin.service.ts`), where one spelling leads to one weapon only.
--
-- The six seeds are the spellings read on hemaratings.com. The table keeps its read rule, so the
-- public reads the column too, and no web role writes the table (0247).

alter table weapon_catalog
  add column hema_ratings_names text[] not null default '{}';

update weapon_catalog set hema_ratings_names = '{Longsword}' where slug = 'longsword';
update weapon_catalog set hema_ratings_names = '{Sabre}' where slug = 'sabre';
update weapon_catalog set hema_ratings_names = '{Single Rapier}' where slug = 'rapier';
update weapon_catalog set hema_ratings_names = '{Rapier and Dagger}' where slug = 'rapier-dagger';
update weapon_catalog set hema_ratings_names = '{Sword and Buckler,Arming Sword & Buckler}' where slug = 'sword-buckler';
update weapon_catalog set hema_ratings_names = '{Sidesword,Single Sidesword}' where slug = 'sidesword';

notify pgrst, 'reload schema';
