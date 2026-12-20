import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ReadableDraftAction } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';

/**
 * Claude's drafts of a later pool round (slice S7, ruling 1062), in the organiser's language: the Pools
 * and their seats, and what goes, each said only when it is so. These words are what Marie says yes to.
 */
type Locale = 'en' | 'fr';
type Prepare = Extract<ReadableDraftAction, { kind: 'prepare_pool_round' }>;
type Draw = Extract<ReadableDraftAction, { kind: 'draw_pool_round' }>;

/** The text of each line: the main one, then one per list item. */
function linesOf(locale: Locale, action: ReadableDraftAction): string[] {
  const html = renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <DraftActionsView actions={[action]} />
    </I18nProvider>,
  );
  return html
    .replace(/<(li|ul|div)\b[^>]*>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replaceAll('&#x27;', "'")
    .split('\n')
    .map((text) => text.trim())
    .filter(Boolean);
}

const pool = (number: number, size: number, tier: 'upper' | 'lower' | null = null) => ({
  number,
  name: `Pool ${number}`,
  size,
  tier,
});
const NO_LOSS = {
  poolsGone: [],
  placedBoutsGone: 0,
  dutiesGone: 0,
  newBoutsWithoutTime: 0,
  renumbers: false,
};

describe('the words of a pool round prepared', () => {
  const FIRST: Prepare = {
    kind: 'prepare_pool_round',
    tournament: 'Longsword Open',
    round: 2,
    teams: false,
    fighters: 12,
    preparedPools: null,
    pools: [pool(5, 6), pool(6, 6)],
    ...NO_LOSS,
    newBoutsWithoutTime: 30,
  };
  /** Upper Pool 6 goes, and the Lower Pool 7 becomes Pool 6. */
  const AGAIN: Prepare = {
    ...FIRST,
    fighters: 17,
    preparedPools: 3,
    pools: [{ ...pool(5, 8, 'upper'), name: 'Gold' }, pool(6, 8, 'lower')],
    poolsGone: [{ name: 'Pool 6', tier: 'upper' }, { tier: 'lower' }],
    placedBoutsGone: 6,
    newBoutsWithoutTime: 4,
    renumbers: true,
  };

  it('for the first time, in EN and in FR', () => {
    expect(linesOf('en', FIRST)).toEqual([
      'Prepare pool round 2 of Longsword Open: 12 Fighters, in 2 Pools',
      'Pools: Pool 5 (6 seats), Pool 6 (6 seats)',
      'Nobody is in these Pools yet: the names come with the draw',
      'No bout has a time or a piste yet',
    ]);
    expect(linesOf('fr', FIRST)).toEqual([
      'Préparer le tour 2 de Longsword Open : 12 combattants, en 2 poules',
      'Poules : Pool 5 (6 places), Pool 6 (6 places)',
      "Personne n'est encore dans ces poules : les noms viennent avec le tirage",
      "Aucun combat n'a encore d'horaire ni de piste",
    ]);
  });

  it('again, with levels: a Pool that goes is named as it is today, with its level', () => {
    expect(linesOf('en', AGAIN)).toEqual([
      'Prepare pool round 2 of Longsword Open again: 17 Fighters, in 2 Pools (it has 3 Pools now)',
      'Upper level: Gold (8 seats)',
      'Lower level: Pool 6 (8 seats)',
      'One Fighter is alone in the Lower level: no Pool and no bout',
      'Nobody is in these Pools yet: the names come with the draw',
      'These Pools go, by the names they have today: Pool 6 (Upper level), a Pool whose name cannot be shown (Lower level)',
      '6 bouts that have a time or a piste go',
      '4 bouts are new and have no time and no piste',
      'Round 3 is prepared too: its Pools take new numbers',
    ]);
    expect(linesOf('fr', AGAIN)).toEqual([
      "Préparer à nouveau le tour 2 de Longsword Open : 17 combattants, en 2 poules (aujourd'hui : 3 poules)",
      'Niveau supérieur : Gold (8 places)',
      'Niveau inférieur : Pool 6 (8 places)',
      'Un combattant est seul au niveau inférieur : ni poule ni combat',
      "Personne n'est encore dans ces poules : les noms viennent avec le tirage",
      "Ces poules disparaissent, sous leurs noms d'aujourd'hui : Pool 6 (niveau supérieur), une poule dont le nom ne peut pas être affiché (niveau inférieur)",
      '6 combats qui ont un horaire ou une piste disparaissent',
      "4 combats sont nouveaux et n'ont ni horaire ni piste",
      'Le tour 3 est préparé aussi : ses poules prennent de nouveaux numéros',
    ]);
  });

  it('one of each, in the singular, for teams', () => {
    const one: Prepare = {
      ...AGAIN,
      tournament: undefined,
      teams: true,
      fighters: 5,
      preparedPools: 1,
      pools: [pool(5, 4)],
      poolsGone: [{ name: 'Pool 6', tier: null }],
      placedBoutsGone: 1,
      newBoutsWithoutTime: 1,
      renumbers: false,
    };
    expect(linesOf('en', one)).toEqual([
      'Prepare pool round 2 of a Tournament whose name cannot be shown again: 5 teams, in 1 Pool (it has 1 Pool now)',
      'Pools: Pool 5 (4 seats)',
      'One team is alone in the Lower level: no Pool and no bout',
      'Nobody is in these Pools yet: the names come with the draw',
      'This Pool goes, by the name it has today: Pool 6',
      '1 bout that has a time or a piste goes',
      '1 bout is new and has no time and no piste',
    ]);
    expect(linesOf('fr', one).filter((_, i) => i !== 1 && i !== 3)).toEqual([
      "Préparer à nouveau le tour 2 de un tournoi dont le nom ne peut pas être affiché : 5 équipes, en 1 poule (aujourd'hui : 1 poule)",
      'Une équipe est seule au niveau inférieur : ni poule ni combat',
      "Cette poule disparaît, sous son nom d'aujourd'hui : Pool 6",
      '1 combat qui a un horaire ou une piste disparaît',
      "1 combat est nouveau et n'a ni horaire ni piste",
    ]);
  });

  it('the referee duties that go, after the bouts that go, in the singular too', () => {
    const duties = (dutiesGone: number, locale: Locale) =>
      linesOf(locale, { ...AGAIN, dutiesGone }).filter((line) => /referee|arbitre/.test(line));
    expect(duties(3, 'en')).toEqual(['3 referee duties go with the Pools and bouts that go']);
    expect(duties(1, 'en')).toEqual(['1 referee duty goes with a Pool or a bout that goes']);
    expect(duties(3, 'fr')).toEqual([
      "3 affectations d'arbitre disparaissent avec les poules et les combats supprimés",
    ]);
    expect(duties(1, 'fr')).toEqual([
      "1 affectation d'arbitre disparaît avec une poule ou un combat supprimé",
    ]);
    expect(duties(0, 'en')).toEqual([]);
    const lines = linesOf('en', { ...AGAIN, dutiesGone: 3 });
    expect(lines.indexOf('3 referee duties go with the Pools and bouts that go')).toBe(
      lines.indexOf('6 bouts that have a time or a piste go') + 1,
    );
  });

  it('on a round prepared already that loses nothing: no line of a loss', () => {
    const same: Prepare = { ...FIRST, ...NO_LOSS, preparedPools: 2 };
    expect(linesOf('en', same)).toHaveLength(3);
  });
});

describe('the words of a pool round drawn', () => {
  const FIRST: Draw = {
    kind: 'draw_pool_round',
    tournament: 'Longsword Open',
    round: 2,
    teams: false,
    goOn: [
      { name: 'Jean Martin', club: 'Lyon AMHE' },
      { name: 'Léa Roux' },
      { name: 'Tom Berger' },
    ],
    goOnLower: [],
    how: 'balanced',
    keepMetApart: true,
    keepClubsApart: true,
    pools: [pool(5, 3)],
    prepared: false,
    again: false,
    told: true,
    mayMoveReferees: false,
    ...NO_LOSS,
    newBoutsWithoutTime: 3,
  };
  /** Drawn again, in a round with levels, after a withdrawal. */
  const AGAIN: Draw = {
    ...FIRST,
    goOn: [{ name: 'Léa Roux' }, { name: 'Jean Martin', club: null }, {}],
    goOnLower: [{ name: 'Tom Berger' }, { name: 'Ana Costa' }],
    how: 'random',
    keepMetApart: false,
    keepClubsApart: false,
    pools: [pool(5, 3, 'upper'), pool(6, 2, 'lower')],
    prepared: true,
    again: true,
    mayMoveReferees: true,
    poolsGone: [{ name: 'Pool 6', tier: 'upper' }],
    placedBoutsGone: 4,
    newBoutsWithoutTime: 0,
  };

  it('for the first time, with nothing prepared, in EN and in FR', () => {
    expect(linesOf('en', FIRST)).toEqual([
      'Draw pool round 2 of Longsword Open: 3 Fighters go on, into 1 Pool',
      'Who goes on, best first: Jean Martin (Lyon AMHE), Léa Roux, Tom Berger',
      'Pools: Pool 5 (3 seats)',
      'Balanced Pools: the ranking is spread over them',
      'Fighters who already met are kept apart, as far as it can be done',
      'Clubs are kept apart, as far as it can be done',
      'Who sits in which Pool is drawn when this is applied',
      'No bout has a time or a piste yet',
      'Each Fighter of round 1 still in who has an account gets a message: their Pool, or their place',
    ]);
    expect(linesOf('fr', FIRST)).toEqual([
      'Tirer le tour 2 de Longsword Open : 3 combattants passent, en 1 poule',
      "Passent, dans l'ordre du classement : Jean Martin (Lyon AMHE), Léa Roux, Tom Berger",
      'Poules : Pool 5 (3 places)',
      'Poules équilibrées : le classement est réparti entre elles',
      'Les combattants qui se sont déjà affrontés sont séparés, autant que possible',
      'Les clubs sont séparés, autant que possible',
      "La place de chacun dans les poules est tirée à l'application du brouillon",
      "Aucun combat n'a encore d'horaire ni de piste",
      'Chaque combattant du tour 1 encore en lice qui a un compte reçoit un message : sa poule, ou son classement',
    ]);
  });

  it('again, with levels: what goes, the seats lost, who is told, the referees', () => {
    expect(linesOf('en', AGAIN)).toEqual([
      'Draw pool round 2 of Longsword Open again: 5 Fighters go on, into 2 Pools',
      'Into the Upper level, best first: Léa Roux, Jean Martin (no club), a person whose name cannot be shown',
      'Into the Lower level, best first: Tom Berger, Ana Costa',
      'Upper level: Pool 5 (3 seats)',
      'Lower level: Pool 6 (2 seats)',
      'Pools made at random',
      'Who sits in which Pool is drawn when this is applied',
      'This Pool goes, by the name it has today: Pool 6 (Upper level)',
      '4 bouts that have a time or a piste go',
      'Seats changed by hand since the last draw are lost',
      'Only the Fighters this moves get a message, when they have an account',
      "If somebody who now fights was to referee at that time, MyClash takes them off that duty within seconds, puts the best free referee in, or nobody when none is free, and tells the Event's admins. For a bout that has no time yet, such a clash only shows in red on the Referees page. A duty that has already started stays as it is, and the admins are told.",
    ]);
    expect(linesOf('fr', AGAIN)).toEqual([
      'Tirer à nouveau le tour 2 de Longsword Open : 5 combattants passent, en 2 poules',
      "Au niveau supérieur, dans l'ordre du classement : Léa Roux, Jean Martin (sans club), une personne dont le nom ne peut pas être affiché",
      "Au niveau inférieur, dans l'ordre du classement : Tom Berger, Ana Costa",
      'Niveau supérieur : Pool 5 (3 places)',
      'Niveau inférieur : Pool 6 (2 places)',
      'Poules faites au hasard',
      "La place de chacun dans les poules est tirée à l'application du brouillon",
      "Cette poule disparaît, sous son nom d'aujourd'hui : Pool 6 (niveau supérieur)",
      '4 combats qui ont un horaire ou une piste disparaissent',
      'Les places changées à la main depuis le dernier tirage sont perdues',
      'Seuls les combattants déplacés par ce tirage reçoivent un message, quand ils ont un compte',
      "Si une personne qui combat maintenant devait arbitrer à ce moment-là, MyClash lui retire cet arbitrage en quelques secondes, met à sa place le meilleur arbitre libre, ou personne s'il n'y en a pas, et prévient les administrateurs de l'événement. Pour un combat qui n'a pas encore d'horaire, un tel conflit s'affiche seulement en rouge sur la page Arbitres. Un arbitrage déjà commencé reste tel quel, et les administrateurs sont prévenus.",
    ]);
  });

  it('one Fighter alone in the Lower level, by name: no Pool, no bout', () => {
    const alone: Draw = {
      ...AGAIN,
      goOnLower: [{ name: 'Tom Berger' }],
      pools: [pool(5, 3, 'upper')],
    };
    expect(linesOf('en', alone)[2]).toBe(
      'Tom Berger is alone in the Lower level: no Pool and no bout',
    );
    expect(linesOf('fr', alone)[2]).toBe('Au niveau inférieur, sans poule ni combat : Tom Berger');
  });

  it('for teams, and for a Tournament nobody can open', () => {
    const teams: Draw = {
      ...FIRST,
      teams: true,
      goOn: [{ name: 'Les Épées' }, {}],
      how: 'by-strength',
      keepClubsApart: false,
    };
    expect(linesOf('en', teams)).toEqual([
      'Draw pool round 2 of Longsword Open: 2 teams go on, into 1 Pool',
      'Who goes on, best first: Les Épées, a team whose name cannot be shown',
      'Pools: Pool 5 (3 seats)',
      'Pools by strength: the best are together in the first one',
      'Teams that already met are kept apart, as far as it can be done',
      'Who sits in which Pool is drawn when this is applied',
      'No bout has a time or a piste yet',
      'Each member of a team of round 1 still in who has an account gets a message: their Pool, or their place',
    ]);
    expect(linesOf('fr', teams).filter((line) => /équipe/i.test(line))).toEqual([
      'Tirer le tour 2 de Longsword Open : 2 équipes passent, en 1 poule',
      "Passent, dans l'ordre du classement : Les Épées, une équipe dont le nom ne peut pas être affiché",
      'Les équipes qui se sont déjà affrontées sont séparées, autant que possible',
      "Chaque membre d'une équipe du tour 1 encore en lice qui a un compte reçoit un message : sa poule, ou son classement",
    ]);
    expect(linesOf('en', { ...teams, again: true }).at(-1)).toBe(
      'Only the members of the teams this moves get a message, when they have an account',
    );
    expect(linesOf('en', { ...teams, told: false }).at(-1)).toBe(
      'No member of a team gets a message: the Tournament is not public',
    );
    expect(linesOf('fr', { ...teams, told: false }).at(-1)).toBe(
      "Aucun membre d'une équipe ne reçoit de message : le tournoi n'est pas public",
    );
    expect(linesOf('en', { ...FIRST, told: false }).at(-1)).toBe(
      'No Fighter gets a message: the Tournament is not public',
    );
    expect(linesOf('fr', { ...FIRST, told: false }).at(-1)).toBe(
      "Aucun combattant ne reçoit de message : le tournoi n'est pas public",
    );
  });
});
