import type {
  ReadableDraftAction,
  ReadablePerson,
  ReadablePoolRound,
  ReadableRoundPool,
} from '@myclash/types';
import type { Translator } from '@myclash/next-i18n/client';
import { counted, DetailList, namesOf } from './PeopleDraftLines';

type PrepareRound = Extract<ReadableDraftAction, { kind: 'prepare_pool_round' }>;
type DrawRound = Extract<ReadableDraftAction, { kind: 'draw_pool_round' }>;
/** Claude's drafts of a later pool round (slice S7, ruling 1062): prepared, or drawn. */
export type PoolRoundDraft = PrepareRound | DrawRound;
export const isPoolRoundDraft = (action: ReadableDraftAction): action is PoolRoundDraft =>
  action.kind === 'prepare_pool_round' || action.kind === 'draw_pool_round';

const tournamentOf = ({ tournament }: ReadablePoolRound, t: Translator) =>
  tournament ?? t('organizer.aiAssistant.readable.tournamentNoName');

/** "24 Fighters", or "8 teams". */
const entrantsOf = (count: number, teams: boolean, t: Translator) =>
  teams
    ? t('organizer.aiAssistant.readable.roundTeams', { count })
    : t('organizer.aiAssistant.readable.roundFighters', { count });

const poolCount = (count: number, t: Translator) =>
  counted(count, t, {
    one: 'organizer.aiAssistant.readable.roundPoolsCountOne',
    many: 'organizer.aiAssistant.readable.roundPoolsCount',
  });

const poolName = ({ name }: { name?: string }, t: Translator) =>
  name ?? t('organizer.aiAssistant.readable.roundPoolNoName');

/** The Pools with their seats: one line, or one per level. */
function poolLines(pools: readonly ReadableRoundPool[], t: Translator): string[] {
  const line = (key: string, of: readonly ReadableRoundPool[]) => {
    const words = of.map((pool) =>
      t('organizer.aiAssistant.readable.roundPool', { pool: poolName(pool, t), count: pool.size }),
    );
    return of.length === 0 ? [] : [t(key, { pools: words.join(', ') })];
  };
  const of = (tier: ReadableRoundPool['tier']) => pools.filter((pool) => pool.tier === tier);
  return [
    ...line('organizer.aiAssistant.readable.roundPools', of(null)),
    ...line('organizer.aiAssistant.readable.roundPoolsUpper', of('upper')),
    ...line('organizer.aiAssistant.readable.roundPoolsLower', of('lower')),
  ];
}

/**
 * The Pools that go, by the name and the level they have today: one that stays may take the name of
 * one that goes ("Pool 6"), so the words say which name it is.
 */
function goneLine(gone: ReadablePoolRound['poolsGone'], t: Translator): string[] {
  if (gone.length === 0) return [];
  const words = gone.map((pool) => {
    const name = { pool: poolName(pool, t) };
    if (pool.tier === 'upper') return t('organizer.aiAssistant.readable.roundPoolUpper', name);
    if (pool.tier === 'lower') return t('organizer.aiAssistant.readable.roundPoolLower', name);
    return name.pool;
  });
  return [
    t(
      gone.length === 1
        ? 'organizer.aiAssistant.readable.roundPoolsGoneOne'
        : 'organizer.aiAssistant.readable.roundPoolsGone',
      { pools: words.join(', ') },
    ),
  ];
}

/** What the write costs, each said only when there is some. `prepared`: the round has its Pools. */
function lossLines(action: ReadablePoolRound, prepared: boolean, t: Translator): string[] {
  const { placedBoutsGone, dutiesGone, newBoutsWithoutTime } = action;
  const some = (count: number, words: { one: string; many: string }) =>
    count === 0 ? [] : [counted(count, t, words)];
  return [
    ...goneLine(action.poolsGone, t),
    ...some(placedBoutsGone, {
      one: 'organizer.aiAssistant.readable.roundPlacedGoneOne',
      many: 'organizer.aiAssistant.readable.roundPlacedGone',
    }),
    ...some(dutiesGone, {
      one: 'organizer.aiAssistant.readable.roundDutiesGoneOne',
      many: 'organizer.aiAssistant.readable.roundDutiesGone',
    }),
    ...(prepared
      ? some(newBoutsWithoutTime, {
          one: 'organizer.aiAssistant.readable.roundNewBoutsOne',
          many: 'organizer.aiAssistant.readable.roundNewBouts',
        })
      : [t('organizer.aiAssistant.readable.roundNoTimes')]),
    ...(action.renumbers
      ? [t('organizer.aiAssistant.readable.roundRenumbers', { next: action.round + 1 })]
      : []),
  ];
}

/**
 * Claude's draft of a later pool round prepared (ruling 1062.3): how many go on and into which Pools,
 * that nobody is in them yet, and what it costs on a round prepared already.
 */
function PrepareRoundLines({ action, t }: { action: PrepareRound; t: Translator }) {
  const { fighters, preparedPools, pools, teams, round } = action;
  const values = {
    round,
    tournament: tournamentOf(action, t),
    entrants: entrantsOf(fighters, teams, t),
    pools: poolCount(pools.length, t),
  };
  const seats = pools.reduce((n, pool) => n + pool.size, 0);
  const alone = teams
    ? 'organizer.aiAssistant.readable.roundAloneTeam'
    : 'organizer.aiAssistant.readable.roundAlone';
  return (
    <>
      {preparedPools === null
        ? t('organizer.aiAssistant.readable.prepareRound', values)
        : t('organizer.aiAssistant.readable.prepareRoundAgain', {
            ...values,
            before: poolCount(preparedPools, t),
          })}
      <DetailList
        lines={[
          ...poolLines(pools, t),
          ...(seats < fighters ? [t(alone)] : []),
          t('organizer.aiAssistant.readable.roundNobodyYet'),
          ...lossLines(action, preparedPools !== null, t),
        ]}
      />
    </>
  );
}

/** Who goes on, best first, by level when the round has some, and whoever is alone in the Lower one. */
function goOnLines({ goOn, goOnLower, pools, teams }: DrawRound, t: Translator): string[] {
  const hidden = t('organizer.aiAssistant.readable.roundTeamNoName');
  // A team's name is not a person's: it is never put in another language.
  const names = (entrants: readonly ReadablePerson[]) =>
    teams ? entrants.map(({ name }) => name ?? hidden).join(', ') : namesOf(entrants, t);
  if (pools.every((pool) => pool.tier === null)) {
    return [t('organizer.aiAssistant.readable.roundGoOn', { names: names(goOn) })];
  }
  return [
    t('organizer.aiAssistant.readable.roundGoOnUpper', { names: names(goOn) }),
    ...(goOnLower.length === 0
      ? []
      : [
          goOnLower.length === 1
            ? t('organizer.aiAssistant.readable.roundGoOnAlone', { name: names(goOnLower) })
            : t('organizer.aiAssistant.readable.roundGoOnLower', { names: names(goOnLower) }),
        ]),
  ];
}

/** Whole literal keys, for the i18n sweep. */
const HOW: Readonly<Record<DrawRound['how'], string>> = {
  balanced: 'organizer.aiAssistant.readable.roundBalanced',
  'by-strength': 'organizer.aiAssistant.readable.roundByStrength',
  random: 'organizer.aiAssistant.readable.roundRandom',
};

/** How the Pools are made, and who is kept apart. */
function howLines({ how, keepMetApart, keepClubsApart, teams }: DrawRound, t: Translator) {
  const met = teams
    ? 'organizer.aiAssistant.readable.roundMetApartTeams'
    : 'organizer.aiAssistant.readable.roundMetApart';
  return [
    t(HOW[how]),
    ...(keepMetApart ? [t(met)] : []),
    ...(keepClubsApart ? [t('organizer.aiAssistant.readable.roundClubsApart')] : []),
  ];
}

/**
 * Who gets a message at the draw: those of the round before still in; on a draw again, only those it
 * moves.
 */
function toldLine({ told, again, teams, round }: DrawRound, t: Translator): string {
  if (!told) {
    return teams
      ? t('organizer.aiAssistant.readable.roundToldNobodyTeams')
      : t('organizer.aiAssistant.readable.roundToldNobody');
  }
  if (again) {
    return teams
      ? t('organizer.aiAssistant.readable.roundToldAgainTeams')
      : t('organizer.aiAssistant.readable.roundToldAgain');
  }
  return teams
    ? t('organizer.aiAssistant.readable.roundToldTeams', { before: round - 1 })
    : t('organizer.aiAssistant.readable.roundTold', { before: round - 1 });
}

/**
 * Claude's draft of the draw of a later pool round (ruling 1062.4): who goes on and into which Pools, how
 * they are made, what it costs, who is told, and what MyClash does with the referees.
 */
function DrawRoundLines({ action, t }: { action: DrawRound; t: Translator }) {
  const { again, goOn, goOnLower, pools, prepared, teams, round } = action;
  const values = {
    round,
    tournament: tournamentOf(action, t),
    entrants: entrantsOf(goOn.length + goOnLower.length, teams, t),
    pools: poolCount(pools.length, t),
  };
  return (
    <>
      {again
        ? t('organizer.aiAssistant.readable.drawRoundAgain', values)
        : t('organizer.aiAssistant.readable.drawRound', values)}
      <DetailList
        lines={[
          ...goOnLines(action, t),
          ...poolLines(pools, t),
          ...howLines(action, t),
          t('organizer.aiAssistant.readable.roundWhoSitsWhere'),
          ...lossLines(action, prepared, t),
          ...(again ? [t('organizer.aiAssistant.readable.roundSeatsLost')] : []),
          toldLine(action, t),
          ...(action.mayMoveReferees ? [t('organizer.aiAssistant.readable.roundReferees')] : []),
        ]}
      />
    </>
  );
}

export function PoolRoundLines({ action, t }: { action: PoolRoundDraft; t: Translator }) {
  return action.kind === 'draw_pool_round' ? (
    <DrawRoundLines action={action} t={t} />
  ) : (
    <PrepareRoundLines action={action} t={t} />
  );
}
