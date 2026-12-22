'use client';

import type { DraftReport, ReportedTeamDraw } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';
import { DetailList, namesOf } from './PeopleDraftLines';
import { ruleLine } from './TeamDraftLines';

/** The ratings of the teams read again: how many, and the accepted teams to look at again. */
export function TeamRatingsReportLines({
  ratings,
}: {
  ratings: NonNullable<DraftReport['ratings']>;
}) {
  const { t } = useI18n();
  const moved = ratings.acceptedMoved.map(
    (name) => name ?? t('organizer.aiAssistant.readable.roundTeamNoName'),
  );
  return (
    <div role="status" className="text-sm text-foreground">
      {t('organizer.aiAssistant.peopleReport.teamRatingsRead', { count: ratings.written })}
      <DetailList
        lines={[
          ...(moved.length > 0
            ? [t('organizer.teams.composition.acceptedMoved', { names: moved.join(', ') })]
            : []),
          t('organizer.aiAssistant.peopleReport.teamRatingsLook'),
        ]}
      />
    </div>
  );
}

/**
 * What a Team draw did (slice S9, ruling 1078), beside "Draft applied.": each new team with its people by
 * seat and the rules it does not meet, and who stayed out. It is stored nowhere: the Teams page has the
 * teams. Said aloud as it appears.
 */
export function TeamDrawReportLines({ draw }: { draw: ReportedTeamDraw }) {
  const { t } = useI18n();
  const { made, leftOut, ratingsNotRead } = draw;
  const teams = (made ?? []).flatMap(({ team, seats, rules }) => {
    const name = team ?? t('organizer.aiAssistant.readable.roundTeamNoName');
    const people = seats.flatMap(({ person }) => person ?? []);
    return [
      t('organizer.aiAssistant.peopleReport.teamDrawn', { team: name, names: namesOf(people, t) }),
      ...rules.map((found) => ruleLine(found, name, t)),
    ];
  });
  return (
    <div role="status" className="text-sm text-foreground">
      {made
        ? t('organizer.aiAssistant.peopleReport.teamsDrawn', { count: made.length })
        : t('organizer.aiAssistant.peopleReport.teamsDrawnNotRead')}
      <DetailList
        lines={[
          ...teams,
          ...(leftOut.length > 0
            ? [t('organizer.teams.draw.leftOut', { names: namesOf(leftOut, t) })]
            : []),
          ...(ratingsNotRead ? [t('organizer.aiAssistant.peopleReport.teamsRatingsNotRead')] : []),
        ]}
      />
    </div>
  );
}
