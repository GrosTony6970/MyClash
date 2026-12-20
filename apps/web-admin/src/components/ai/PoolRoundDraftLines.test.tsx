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
const NO_LOSS = { poolsGone: [], placedBoutsGone: 0, newBoutsWithoutTime: 0, renumbers: false };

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

  it('on a round prepared already that loses nothing: no line of a loss', () => {
    const same: Prepare = { ...FIRST, ...NO_LOSS, preparedPools: 2 };
    expect(linesOf('en', same)).toHaveLength(3);
  });
});
