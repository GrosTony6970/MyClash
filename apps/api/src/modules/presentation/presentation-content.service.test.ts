import { NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import {
  ANNA,
  BLUE,
  chloe,
  CHLOE,
  contentOf,
  final,
  FINAL,
  HIDDEN,
  MET,
  person,
  profile,
  RED,
  shown,
} from './presentation-content.fixtures';
import { PRESENTATION_SELECT } from './presentation-content.service';

/**
 * What the big screen says of the two sides of a final (ruling 1826), of whom, and from which reads.
 */

const redOf = async (over: SupabaseRow) =>
  shown(
    await contentOf(final({ red: { id: 'reg-anna', persons: person(over) } })).service.ofBout(
      FINAL,
    ),
  ).red;

describe('the two sides of a final', () => {
  it('says the name, the school, the photo, the text, the numbers there are, and the meetings', async () => {
    const answer = await contentOf().service.ofBout(FINAL);
    // Strictly: a number that does not exist is a key that is not there (ruling 1833).
    expect(answer).toStrictEqual({ shown: true, red: RED, blue: BLUE, met: MET });
  });

  it('puts no id, no email and no bio on the wire', async () => {
    const answer = await contentOf().service.ofBout(FINAL);
    const keys: string[] = [];
    const words: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'string') words.push(value);
      if (typeof value !== 'object' || value === null) return;
      for (const [key, inside] of Object.entries(value)) {
        keys.push(key);
        walk(inside);
      }
    };
    walk(answer);
    expect(keys.filter((key) => /id$|email|bio|slug|hidden/i.test(key))).toEqual([]);
    expect(words.filter((word) => /^(gp|reg|p|m)-|@|^\d+$|life story/.test(word))).toEqual([]);
    expect(words).toContain('Verdier');
  });

  it('reads the bout with each column it needs, and asks each source for the right Fighter', async () => {
    const { service, db, fighters, headToHead, ratings } = contentOf();
    await service.ofBout(FINAL);

    const side = (colour: string) =>
      `${colour}:registrations!matches_${colour}_registration_id_fkey(id,persons(given_name,family_name,hema_ratings_id,presentation_text,presentation_text_hidden,clubs(name,logo_url),global_persons(id,photo_url,hema_ratings_id,presentation_text,deleted_at,merged_into_id,account_deleted_at)))`;
    expect(PRESENTATION_SELECT).toBe(
      'id,status,locked_at,red_registration_id,blue_registration_id,red_team_id,blue_team_id,' +
        'phases!inner(type,config_json,tournaments!inner(weapon,presentation_from)),bracket_slots(round,position),' +
        `${side('red')},${side('blue')}`,
    );
    expect(selectsFor(db.from, 'matches')).toEqual([
      PRESENTATION_SELECT,
      'status, started_at, end_reason, red_registration_id, blue_registration_id, red_team_id, blue_team_id, winner_registration_id, winner_team_id',
    ]);
    expect(filtersFor(db.from, 'matches', 'eq')).toEqual([['id', FINAL]]);
    expect(filtersFor(db.from, 'matches', 'or')).toEqual([
      ['red_registration_id.in.(reg-anna,reg-chloe),blue_registration_id.in.(reg-anna,reg-chloe)'],
    ]);
    // The public career, all weapons: no card and no protest is asked for.
    const own = { placesOf: expect.any(Function) as unknown };
    expect(fighters.getCareerForFighter.mock.calls).toStrictEqual([
      [ANNA, {}, own],
      [CHLOE, {}, own],
    ]);
    expect(fighters.manualMedalsOf.mock.calls).toEqual([[ANNA], [CHLOE]]);
    expect(headToHead.ofBout.mock.calls).toEqual([[FINAL]]);
    expect(ratings.resolveWeaponRatings.mock.calls).toEqual([
      [['112233', '445566'], [], ['Longsword']],
    ]);
  });

  it('a Fighter with no first name keeps an empty one, and a name is not cut in two', async () => {
    expect(await redOf({ given_name: '', family_name: 'Le Goff de Kerity' })).toMatchObject({
      givenName: '',
      familyName: 'Le Goff de Kerity',
    });
  });

  it('a Fighter of no school has none', async () => {
    expect(await redOf({ clubs: null })).toMatchObject({ club: null });
  });
});

describe('a bout with nothing to show', () => {
  const setting = (from: string) => ({
    phases: {
      type: 'single_elim',
      config_json: { bracketSize: 8 },
      tournaments: { weapon: 'Longsword', presentation_from: from },
    },
  });
  it.each<[string, SupabaseRow]>([
    ['one the setting leaves out', setting('off')],
    ['a locked one', { locked_at: '2026-12-27T16:00:00Z' }],
    // Every final ever fought has its public address: none of them may start the reads.
    ...['running', 'paused', 'completed', 'voided'].map((status): [string, SupabaseRow] => [
      `one that is ${status}`,
      { status },
    ]),
    ['one that waits for its blue Fighter', { blue_registration_id: null, blue: null }],
    // Until the slice of ruling 1827, which gives a team its answer.
    [
      'two teams',
      {
        red_registration_id: null,
        blue_registration_id: null,
        red: null,
        blue: null,
        red_team_id: 'team-lyon',
        blue_team_id: 'team-dijon',
      },
    ],
  ])('%s: no other read is made', async (_name, over) => {
    const { service, db, fighters, headToHead, ratings } = contentOf(final(over));
    expect(await service.ofBout(FINAL)).toEqual({ shown: false });
    expect(queriedTables(db.from)).toEqual(['matches']);
    for (const read of [fighters.getCareerForFighter, headToHead.ofBout]) {
      expect(read).not.toHaveBeenCalled();
    }
    expect(ratings.resolveWeaponRatings).not.toHaveBeenCalled();
  });

  it('an unknown bout is not found', async () => {
    await expect(contentOf().service.ofBout('m-nowhere')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('a Fighter whose profile the public cannot open', () => {
  const AT = '2026-12-01T00:00:00Z';
  const OWN = { presentation_text: 'Champion 2025.' };
  it.each<[string, SupabaseRow | null, string | null]>([
    ['no profile at all', null, null],
    ['one merged away', profile(ANNA, { merged_into_id: 'gp-other' }), RED.photoUrl],
    ['one deleted', profile(ANNA, { deleted_at: AT }), RED.photoUrl],
    ['one erased', profile(ANNA, { account_deleted_at: AT }), RED.photoUrl],
    [
      'one known through hidden entries alone',
      profile(HIDDEN, { photo_url: RED.photoUrl }),
      RED.photoUrl,
    ],
  ])(
    '%s: the name, the school, the photo and the bouts of the day alone',
    async (_n, held, url) => {
      const { service, fighters, ratings } = contentOf(
        // A number the organiser typed on the entry asks for no rank either.
        final({
          red: {
            id: 'reg-anna',
            persons: person({ global_persons: held, hema_ratings_id: '112233' }),
          },
        }),
      );
      const { givenName, familyName, club, kind, boutsWon } = RED;
      expect(shown(await service.ofBout(FINAL)).red).toStrictEqual({
        kind,
        givenName,
        familyName,
        photoUrl: url,
        club,
        text: null,
        boutsWon,
      });
      expect(fighters.getCareerForFighter.mock.calls.map(([id]) => id)).toEqual([CHLOE]);
      expect(fighters.manualMedalsOf.mock.calls).toEqual([[CHLOE]]);
      expect(ratings.resolveWeaponRatings.mock.calls[0]?.[0]).toEqual(['445566']);
    },
  );

  it('shows the organiser’s text for this Event', async () => {
    expect(await redOf({ global_persons: null, ...OWN })).toMatchObject({ text: 'Champion 2025.' });
  });
});

describe('the text of a Fighter’s own step', () => {
  it.each<[string, SupabaseRow, string | null]>([
    ['the profile’s', {}, 'Never late.'],
    ['the organiser’s, before the profile’s', { presentation_text: 'Champion.' }, 'Champion.'],
    ['hidden', { presentation_text: 'Champion.', presentation_text_hidden: true }, null],
    ['none', { global_persons: profile(ANNA, { presentation_text: null }) }, null],
  ])('%s', async (_name, over, text) => {
    expect(await redOf(over)).toMatchObject({ text });
  });
});

describe('the HEMA Ratings rank', () => {
  it('is looked up by the entry’s own number before the profile’s', async () => {
    const { service, ratings } = contentOf(
      final({ red: { id: 'reg-anna', persons: person({ hema_ratings_id: '778899' }) } }),
    );
    expect(shown(await service.ofBout(FINAL)).red).not.toHaveProperty('hemaRank');
    expect(ratings.resolveWeaponRatings.mock.calls[0]?.[0]).toEqual(['778899', '445566']);
  });

  it('a Fighter with no number has none, whatever the name finds', async () => {
    expect(
      await redOf({ global_persons: profile(ANNA, { hema_ratings_id: null }) }),
    ).not.toHaveProperty('hemaRank');
  });

  it('a Tournament with no weapon has none, and asks for none', async () => {
    const phases = final()['phases'] as { tournaments: object };
    const noWeapon = {
      phases: { ...phases, tournaments: { ...phases.tournaments, weapon: null } },
    };
    const { service, ratings } = contentOf(final(noWeapon));
    expect(shown(await service.ofBout(FINAL)).red).not.toHaveProperty('hemaRank');
    expect(ratings.resolveWeaponRatings).not.toHaveBeenCalled();
  });
});

describe('no meeting to tell of', () => {
  it.each<[string, SupabaseRow]>([
    ['the same person on both sides', { blue: { id: 'reg-chloe', persons: person() } }],
    [
      'one side with no profile',
      { blue: { id: 'reg-chloe', persons: chloe({ global_persons: null }) } },
    ],
  ])('%s: the screen works, with no line', async (_name, over) => {
    const { service, headToHead } = contentOf(final(over));
    headToHead.ofBout.mockResolvedValue({ shown: false });
    const answer = shown(await service.ofBout(FINAL));
    expect(answer.met).toBeNull();
    expect(answer.red).toStrictEqual(RED);
    expect(answer.blue).toMatchObject({ kind: 'fighter', boutsWon: { won: 0, fought: 1 } });
  });
});
