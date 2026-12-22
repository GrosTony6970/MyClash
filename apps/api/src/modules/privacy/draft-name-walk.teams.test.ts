import { describe, expect, it } from 'vitest';
import { sameNameKey } from '../identity/same-name';
import {
  LYON_A,
  P,
  PARIS_B,
  person,
  type Who,
} from '../organizer-ai-assistant/team-drafts.fixtures';
import {
  askOf,
  draftOf,
  teamGround,
  wordsOf,
  type World,
} from '../organizer-ai-assistant/teams-save.fixtures';
import { deleteTeamAction, readableTeamDelete } from '../organizer-ai-assistant/team-delete-action';
import { EVENT } from '../organizer-ai-assistant/organizer-ai-assistant.row-drafts.fixtures';
import { drawTeamsAction } from '../organizer-ai-assistant/team-draw-action';
import { readableTeamDraw } from '../organizer-ai-assistant/team-draw-draft';
import type { TeamsDraft } from '../organizer-ai-assistant/teams-save-draft';
import { idsBesideTheirName, withoutPerson, type ErasedPerson } from './draft-name-walk';

/**
 * A person erased from a stored draft of teams (slice S9; rulings 1067, 1080): wherever the draft names
 * them, their name goes. A team that has their name keeps it.
 */
const MARKER = 'Removed profile 1a2b3c4d';
const erasing = (who: Who, over: Partial<ErasedPerson> = {}): ErasedPerson => ({
  marker: MARKER,
  ids: new Set([P[who]]),
  names: new Set([sameNameKey({ givenName: person(who).name, familyName: null })!]),
  hemaRatingsIds: new Set(),
  goneIds: new Set(),
  ...over,
});
const erase = (draft: TeamsDraft, who: ErasedPerson) => {
  const { actions, isNamed } = withoutPerson([draft], who);
  return { draft: (actions as TeamsDraft[])[0]!, isNamed };
};
const seat = (n: number, personId: string) => ({ seat: n, personId });

/** Paul leaves a team of his name, and comes onto Paris B, over a rating rule he breaks; Marc is Captain. */
const WORLD: World = {
  tournament: { team_rules: [{ kind: 'member_rating', max: 1600, unratedAs: 1700 }] },
  lyon: {
    seats: ['marc', 'paul'],
    reserves: ['anna'],
    captain: 'marc',
    over: { name: 'Paul Petit' },
  },
};
const stored = () =>
  draftOf(
    WORLD,
    askOf(LYON_A, 'Paul Petit', {
      remove: [P.paul],
      captain: P.anna,
      accept: ['member_rating'],
    }),
    askOf(PARIS_B, 'Paris B', { seats: [seat(3, P.paul)], accept: ['member_rating'] }),
  );

describe('an erasure over a draft of teams', () => {
  it('takes the name of somebody who leaves, joins and breaks a rule; their team keeps it', async () => {
    const before = await stored();
    expect(JSON.stringify(before.teams[1])).toContain('Paul Petit');
    const { draft, isNamed } = erase(before, erasing('paul'));
    expect(isNamed).toBe(true);
    expect(draft.teams[0]).toMatchObject({ name: 'Paul Petit', leaves: [{ name: MARKER }] });
    expect(draft.teams[1]).toMatchObject({
      name: 'Paris B',
      joins: [{ name: MARKER }],
      seats: [{ person: { name: 'Léa Roux' } }, {}, { person: { name: MARKER } }],
    });
    expect(draft.teams[1]!.rules[0]!.people.map(({ name }) => name)).toEqual([
      'Léa Roux',
      'Tom Berger',
      MARKER,
    ]);
    // Only the team's own name is left.
    expect(JSON.stringify(draft).split('Paul Petit')).toHaveLength(
      JSON.stringify(before.teams[0]!.ask).split('Paul Petit').length + 1,
    );
    // The words still stand: the draft is a draft of teams.
    expect(wordsOf(draft).kind).toBe('save_teams');
    expect(JSON.stringify(wordsOf(draft).teams[1])).not.toContain('Paul Petit');
  });

  it.each<[string, Who]>([
    ['the Captain of before', 'marc'],
    ['a Reserve, the Captain after', 'anna'],
    ['somebody who stays', 'tom'],
  ])('takes the name of %s', async (_, who) => {
    const { draft, isNamed } = erase(await stored(), erasing(who));
    expect(isNamed).toBe(true);
    expect(JSON.stringify(draft)).not.toContain(person(who).name);
  });

  it('takes a member of a team to delete, and leaves the team its name', async () => {
    const { owners, ground } = await teamGround(WORLD);
    const built = await deleteTeamAction(owners, ground, LYON_A);
    const { action } = built as { action: Record<string, unknown> };
    const { actions, isNamed } = withoutPerson([action], erasing('paul'));
    expect(isNamed).toBe(true);
    expect(readableTeamDelete((actions as Record<string, unknown>[])[0]!)).toMatchObject({
      team: 'Paul Petit',
      members: [{ name: 'Marc Duval' }, { name: MARKER }, { name: 'Anna Costa' }],
    });
  });

  it('takes somebody out of a draw by rating, wherever it names them', async () => {
    const rated = { nils: 1700, zoe: 1600, jeanLyon: 1500 };
    const { db, owners, ground } = await teamGround({ rated });
    const built = await drawTeamsAction({ db, owners, eventId: EVENT }, ground, {
      personIds: [P.nils, P.zoe, P.jeanLyon, P.jeanParis],
      order: 'byRating',
      language: 'fr',
    });
    const { action } = built as { action: Record<string, unknown> };
    for (const who of ['nils', 'jeanParis'] as const) {
      const { actions, isNamed } = withoutPerson([action], erasing(who));
      expect(isNamed).toBe(true);
      const words = readableTeamDraw((actions as Record<string, unknown>[])[0]!);
      expect(words.kind).toBe('draw_teams');
      const said = JSON.stringify(words);
      // In the list of who is drawn, then on a team or among those who stay out.
      expect(said.split(MARKER)).toHaveLength(3);
      expect(said).not.toContain(who === 'nils' ? 'Nils' : 'Paris Escrime');
    }
  });

  // An organiser deleted their Person and added them again: the draft holds an id nobody has.
  it('finds them by name beside an id nobody has any more, and leaves the team its name', async () => {
    const before = await stored();
    const again = erasing('paul', { ids: new Set() });
    expect(new Set(idsBesideTheirName([before], again))).toEqual(new Set([P.paul]));
    const { draft } = erase(before, { ...again, goneIds: new Set([P.paul]) });
    expect(draft.teams[0]!.name).toBe('Paul Petit');
    expect(JSON.stringify(draft.teams[1])).not.toContain('Paul Petit');
  });
});
