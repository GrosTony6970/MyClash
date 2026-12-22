/**
 * What saving a Fighter's medals, clubs and weapons writes (migration 0343). Each list: a call with one
 * good row and one bad one is refused and the saved rows are still there; a good call puts the new list
 * in the old one's place, in its order, and leaves another Fighter's alone.
 */
import { P, check, id, scenario } from './merge-probe-fixture.mjs';

const CLUB = { old: id(71), first: id(72), second: id(73) };
const WEAPON = { old: id(81), first: id(82), second: id(83) };

const medal = (competition, rank = 1) => ({ competition, year: 2024, rank, weapon: 'Longsword' });
const club = (club_id, role, sort_order) => ({ club_id, role, sort_order });
const weapon = (weapon_id, level = null, style = null) => ({
  weapon_id,
  favorite: level !== null,
  level,
  style,
});

const medalsOf = (q, person) =>
  q`SELECT competition, year, rank, weapon, sort_order FROM fighter_manual_medals
      WHERE global_person_id = ${person} ORDER BY sort_order`.then((rows) => [...rows]);
const clubsOf = (q, person) =>
  q`SELECT club_id, role, sort_order FROM fighter_clubs
      WHERE global_person_id = ${person} ORDER BY role, sort_order`.then((rows) => [...rows]);
const weaponsOf = (q, person) =>
  q`SELECT weapon_id, favorite, level, style, sort_order FROM fighter_weapons
      WHERE global_person_id = ${person} ORDER BY sort_order`.then((rows) => [...rows]);

/** `saved` and `good`: the list as the API sends it. `kept` and `after`: the rows it leaves. */
const LISTS = [
  {
    what: 'medals',
    replace: (q, person, list) =>
      q`SELECT public.replace_fighter_manual_medals(${person}, ${JSON.stringify(list)}::text::jsonb)`,
    read: medalsOf,
    saved: [medal('Old Cup')],
    kept: [{ ...medal('Old Cup'), sort_order: 0 }],
    bad: ['a medal of rank 4', '23514', [medal('New Cup'), medal('Fourth Cup', 4)]],
    good: [medal('Zurich Cup', 3), medal('Aachen Cup', 1)],
    after: [
      { ...medal('Zurich Cup', 3), sort_order: 0 },
      { ...medal('Aachen Cup', 1), sort_order: 1 },
    ],
  },
  {
    what: 'clubs',
    replace: (q, person, list) =>
      q`SELECT public.replace_fighter_clubs(${person}, ${JSON.stringify(list)}::text::jsonb)`,
    read: clubsOf,
    saved: [club(CLUB.old, 'main', 0)],
    kept: [club(CLUB.old, 'main', 0)],
    bad: [
      'a club of role guest',
      '23514',
      [club(CLUB.first, 'main', 0), club(CLUB.second, 'guest', 0)],
    ],
    good: [
      club(CLUB.old, 'main', 0),
      club(CLUB.second, 'secondary', 0),
      club(CLUB.first, 'secondary', 1),
    ],
    after: [
      club(CLUB.old, 'main', 0),
      club(CLUB.second, 'secondary', 0),
      club(CLUB.first, 'secondary', 1),
    ],
  },
  {
    what: 'weapons',
    replace: (q, person, list) =>
      q`SELECT public.replace_fighter_weapons(${person}, ${JSON.stringify(list)}::text::jsonb)`,
    read: weaponsOf,
    saved: [weapon(WEAPON.old)],
    kept: [{ ...weapon(WEAPON.old), sort_order: 0 }],
    bad: ['one weapon twice', '23505', [weapon(WEAPON.first), weapon(WEAPON.first)]],
    good: [weapon(WEAPON.second, 'advanced', 'KDF'), weapon(WEAPON.first)],
    after: [
      { ...weapon(WEAPON.second, 'advanced', 'KDF'), sort_order: 0 },
      { ...weapon(WEAPON.first), sort_order: 1 },
    ],
  },
];

/** The code of the error a call raises, or null: what it wrote then stays, and the next read shows it. */
const refusedWith = (q, call) =>
  q.savepoint(call).then(
    () => null,
    (error) => error.code,
  );

async function clubsAndWeapons(q) {
  for (const [name, clubId] of Object.entries(CLUB))
    await q`INSERT INTO clubs (id, slug, name) VALUES (${clubId}, ${`list-probe-${name}`}, ${`List probe ${name}`})`;
  for (const [name, weaponId] of Object.entries(WEAPON))
    await q`INSERT INTO weapon_catalog (id, slug, name)
      VALUES (${weaponId}, ${`list-probe-${name}`}, ${`List probe ${name}`})`;
}

export async function listsReplacedInOneWrite(tx) {
  for (const { what, replace, read, saved, kept, bad, good, after } of LISTS)
    await scenario(tx, async (q) => {
      await clubsAndWeapons(q);
      await replace(q, P.target, saved);
      await replace(q, P.third, saved);
      const [name, code, list] = bad;
      check(`${name} is refused`, await refusedWith(q, (sp) => replace(sp, P.target, list)), code);
      check(`${name}: the saved ${what} are still there`, await read(q, P.target), kept);
      await replace(q, P.target, good);
      check(`the new ${what} take the place of the old, in order`, await read(q, P.target), after);
      check(`another Fighter's ${what} stay`, await read(q, P.third), kept);
      await replace(q, P.target, []);
      check(`an empty list clears the ${what}`, await read(q, P.target), []);
    });
}
