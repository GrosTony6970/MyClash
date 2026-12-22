'use client';

import type { ReadableTeamDeleteDraft } from '@myclash/types';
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
