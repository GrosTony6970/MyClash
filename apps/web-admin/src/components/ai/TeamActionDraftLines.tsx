'use client';

import type { ReadableTeamDeleteDraft, ReadableTeamDrawDraft } from '@myclash/types';
import type { TeamOutStatus } from '@myclash/types/team-out';
import type { Translator } from '@myclash/next-i18n/client';
import { DetailList, namesOf } from './PeopleDraftLines';

/**
 * Claude's drafts of what an organiser does to a team, or to all of them (slice S9; rulings 1076, 1080). A
 * person's name goes through `personName` (`namesOf`); a team's stands as it was typed.
 */
const OUT_WORDS: Readonly<Record<TeamOutStatus, string>> = {
  withdrawn: 'organizer.teams.out.withdrawn',
  disqualified: 'organizer.teams.out.disqualified',
};

/** "Lyon B is out of the tournament: Withdrawn", for a team that is. */
export const outLine = (out: TeamOutStatus | undefined, team: string, t: Translator) =>
  out ? [t('organizer.aiAssistant.readable.teamOut', { team, status: t(OUT_WORDS[out]) })] : [];

/** The team and its Tournament, as the sentence of a draft names them. */
const namedIn = (
  action: { team?: string | undefined; tournament?: string | undefined },
  t: Translator,
) => ({
  team: action.team ?? t('organizer.aiAssistant.readable.roundTeamNoName'),
  tournament: action.tournament ?? t('organizer.aiAssistant.readable.tournamentNoName'),
});

/** What a draw by rating makes, which nothing is left to chance of; at random, what is said of it instead. */
function dealtLines({ byRating, leftOut }: ReadableTeamDrawDraft, t: Translator): string[] {
  if (!byRating) {
    return [
      t('organizer.aiAssistant.readable.drawTeamsAfterYes'),
      ...(leftOut > 0
        ? [t('organizer.aiAssistant.readable.drawTeamsLeftOut', { count: leftOut })]
        : []),
    ];
  }
  const { teams, unrated, leftOut: out } = byRating;
  return [
    ...teams.map((team, at) =>
      t('organizer.aiAssistant.readable.drawTeamsTeam', { n: at + 1, seats: namesOf(team, t) }),
    ),
    ...(out.length > 0
      ? [t('organizer.aiAssistant.readable.drawTeamsOut', { names: namesOf(out, t) })]
      : []),
    ...(unrated > 0
      ? [t('organizer.aiAssistant.readable.drawTeamsUnrated', { count: unrated })]
      : []),
  ];
}

/** Claude's draft of a Team draw (rulings 1078, 1080.10): how many, who, and what is known of the teams. */
export function TeamDrawLines({ action, t }: { action: ReadableTeamDrawDraft; t: Translator }) {
  const { order, people, size, teams, rules, language } = action;
  const { tournament } = namedIn(action, t);
  const counts = { tournament, people: people.length, size, teams };
  const some = (key: string, referee: boolean | null) => {
    const of = people.filter((one) => one.referee === referee);
    return of.length > 0 ? [t(key, { names: namesOf(of, t) })] : [];
  };
  return (
    <>
      {order === 'random'
        ? t('organizer.aiAssistant.readable.drawTeamsRandom', counts)
        : t('organizer.aiAssistant.readable.drawTeamsByRating', counts)}
      <DetailList
        lines={[
          t('organizer.aiAssistant.readable.drawTeamsPeople', { names: namesOf(people, t) }),
          ...some('organizer.aiAssistant.readable.drawTeamsReferees', true),
          ...some('organizer.aiAssistant.readable.drawTeamsNoProfile', null),
          ...dealtLines(action, t),
          ...(rules ? [t('organizer.aiAssistant.readable.drawTeamsRules')] : []),
          language === 'fr'
            ? t('organizer.aiAssistant.readable.drawTeamsNamedFr')
            : t('organizer.aiAssistant.readable.drawTeamsNamedEn'),
        ]}
      />
    </>
  );
}

/** Claude's draft that deletes a team: who is on it, and the Pools it leaves. */
export function TeamDeleteLines({ action, t }: { action: ReadableTeamDeleteDraft; t: Translator }) {
  const { members, pools, out } = action;
  const names = namedIn(action, t);
  const poolNames = pools.map(
    (pool) => pool ?? t('organizer.aiAssistant.readable.roundPoolNoName'),
  );
  return (
    <>
      {t('organizer.aiAssistant.readable.deleteTeam', names)}
      <DetailList
        lines={[
          ...outLine(out, names.team, t),
          members.length === 0
            ? t('organizer.aiAssistant.readable.deleteTeamNobody')
            : t('organizer.aiAssistant.readable.deleteTeamMembers', { names: namesOf(members, t) }),
          ...(poolNames.length > 0
            ? [t('organizer.aiAssistant.readable.deleteTeamPools', { pools: poolNames.join(', ') })]
            : []),
        ]}
      />
    </>
  );
}
