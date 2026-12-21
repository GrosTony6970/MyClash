'use client';

import type { ReadableAutoAssignDraft, ReadablePlannedPlace } from '@myclash/types';
import { useI18n, type Translator } from '@myclash/next-i18n/client';
import { emptyPlaceText } from '@myclash/rulesets/scheduling/referee-reason-text';
import { formatInZone, localeToBcp47 } from '@myclash/time';
import { counted, DetailList, namesOf } from './PeopleDraftLines';

/** The start of a Pool, a Swiss round or a bracket bout, on the Event's clock. */
const START: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
};

/** The place's own name, else the roles it takes: "Assesseur / Table". */
const placeName = ({ place, roles }: ReadablePlannedPlace, t: Translator): string =>
  place ??
  (roles.length > 0 ? roles.join(' / ') : t('organizer.aiAssistant.readable.crewRoleNoName'));

/** Who comes: in which role, when the place takes several, and on which bouts, when not on all. */
function takerWords(taker: ReadablePlannedPlace['takes'][number], t: Translator): string {
  const { role, bouts, ...person } = taker;
  const name = namesOf([person], t);
  const known = role ? t('organizer.aiAssistant.readable.planTakesRole', { name, role }) : name;
  return bouts
    ? t('organizer.aiAssistant.readable.planTakesBouts', { name: known, bouts: bouts.join(', ') })
    : known;
}

/** What one place changes: who comes, who goes, and why nobody was found. */
function placeLines(place: ReadablePlannedPlace, t: Translator): string[] {
  const { takes, leaves, empty } = place;
  const role = placeName(place, t);
  const reasons = (empty?.reasons ?? []).map(({ code }) => emptyPlaceText(t, code)).join(', ');
  return [
    ...(takes.length > 0
      ? [
          t('organizer.aiAssistant.readable.crewPlace', {
            role,
            referee: takes.map((taker) => takerWords(taker, t)).join(', '),
          }),
        ]
      : []),
    ...(leaves.length > 0
      ? [t('organizer.aiAssistant.readable.crewLeaving', { role, names: namesOf(leaves, t) })]
      : []),
    ...(empty
      ? [
          empty.bouts === 'some'
            ? t('organizer.aiAssistant.readable.planEmptySome', { role })
            : t('organizer.aiAssistant.readable.planEmpty', { role }),
        ].map((words) => (reasons ? `${words} ${reasons}` : words))
      : []),
  ];
}

/** How much the plan leaves as it is. */
function leftAlone(action: ReadableAutoAssignDraft, t: Translator): string[] {
  const { unitsAsTheyAre, keptByHand, startedUnits } = action;
  return [
    ...(unitsAsTheyAre > 0
      ? [
          counted(unitsAsTheyAre, t, {
            one: 'organizer.aiAssistant.readable.planSameOne',
            many: 'organizer.aiAssistant.readable.planSame',
          }),
        ]
      : []),
    ...(keptByHand > 0
      ? [
          counted(keptByHand, t, {
            one: 'organizer.aiAssistant.readable.planByHandOne',
            many: 'organizer.aiAssistant.readable.planByHand',
          }),
        ]
      : []),
    ...(startedUnits > 0
      ? [
          counted(startedUnits, t, {
            one: 'organizer.aiAssistant.readable.planStartedOne',
            many: 'organizer.aiAssistant.readable.planStarted',
          }),
        ]
      : []),
  ];
}

/**
 * Claude's draft of a plan of auto-assign (slice S8, ruling 1063.7): each Pool, Swiss round or bracket bout
 * where a place changes or stays empty, by its start, then how much is left as it is.
 */
export function AutoAssignLines({ action }: { action: ReadableAutoAssignDraft }) {
  const { t, locale } = useI18n();
  const bcp47 = localeToBcp47(locale);
  return (
    <>
      {t('organizer.aiAssistant.readable.plan')}
      <ul className="mt-1 space-y-2">
        {action.units.map(({ unit, start, uncheckedFighters, places }, index) => {
          const name = unit ?? t('organizer.aiAssistant.readable.planUnitNoName');
          const time = start ? formatInZone(start, action.timezone, START, bcp47) : '';
          return (
            <li key={index}>
              {time
                ? t('organizer.aiAssistant.readable.planUnit', { unit: name, time })
                : t('organizer.aiAssistant.readable.planUnitNoTime', { unit: name })}
              <DetailList
                lines={[
                  ...places.flatMap((place) => placeLines(place, t)),
                  ...(uncheckedFighters ? [t('organizer.refereesPage.uncheckedFighters')] : []),
                ]}
              />
            </li>
          );
        })}
      </ul>
      <DetailList lines={leftAlone(action, t)} />
    </>
  );
}
