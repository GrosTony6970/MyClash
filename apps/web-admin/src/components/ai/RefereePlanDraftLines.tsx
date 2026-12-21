'use client';

import type {
  DraftReport,
  ReadableAutoAssignDraft,
  ReadableImpossibleDuty,
  ReadableLockDraft,
  ReadableNotTold,
  ReadablePlannedPlace,
  ReadableUnlockDraft,
} from '@myclash/types';
import { useI18n, type Translator } from '@myclash/next-i18n/client';
import {
  emptyPlaceText,
  refereeReasonText,
  type RefereeReasonTextCode,
} from '@myclash/rulesets/scheduling/referee-reason-text';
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

/** "6 assignments", "5 referees": the two counts of a lock and of an unlock. */
const countsOf = ({ duties, referees }: { duties: number; referees: number }, t: Translator) => ({
  duties: counted(duties, t, {
    one: 'organizer.aiAssistant.readable.lockDutiesOne',
    many: 'organizer.aiAssistant.readable.lockDuties',
  }),
  referees: counted(referees, t, {
    one: 'organizer.aiAssistant.readable.lockRefereesOne',
    many: 'organizer.aiAssistant.readable.lockReferees',
  }),
});

/** Why somebody gets no message. Whole literal keys, for the i18n sweep. */
const NOT_TOLD: Readonly<Record<ReadableNotTold, string>> = {
  no_account: 'organizer.aiAssistant.readable.lockNoAccount',
  not_public: 'organizer.aiAssistant.readable.lockNotPublic',
  nothing_to_come: 'organizer.aiAssistant.readable.lockNothingToCome',
};

function notToldLines(notTold: ReadableLockDraft['notTold'], t: Translator): string[] {
  return (Object.keys(NOT_TOLD) as ReadableNotTold[]).flatMap((why) => {
    const people = notTold.filter((person) => person.why === why);
    return people.length > 0 ? [t(NOT_TOLD[why], { names: namesOf(people, t) })] : [];
  });
}

/** An assignment that breaks a rule, and that the draft sends all the same: the yes is to each of them. */
function impossibleLine(duty: ReadableImpossibleDuty, t: Translator): string {
  const { unit, role, started, reasons, ...person } = duty;
  const words = t('organizer.aiAssistant.readable.lockAnyway', {
    referee: namesOf([person], t),
    role: role ?? t('organizer.aiAssistant.readable.crewRoleNoName'),
    unit: unit ?? t('organizer.aiAssistant.readable.planUnitNoName'),
    reasons: reasons
      .map(({ code, label }) => refereeReasonText(t, code as RefereeReasonTextCode, label))
      .join('; '),
  });
  return started ? `${words} ${t('organizer.aiAssistant.readable.lockAnywayStarted')}` : words;
}

/**
 * Claude's draft that locks the referees (slice S8, ruling 1063.8): who gets a message, who does not and
 * why, what stays empty, and each assignment that is sent although it breaks a rule.
 */
export function LockLines({ action }: { action: ReadableLockDraft }) {
  const { t } = useI18n();
  const { told, notTold, dutiesNotPublic, emptyPlaces, impossible } = action;
  return (
    <>
      {t('organizer.aiAssistant.readable.lock', countsOf(action, t))}
      <DetailList
        lines={[
          ...impossible.map((duty) => impossibleLine(duty, t)),
          told.length > 0
            ? t('organizer.aiAssistant.readable.lockTold', { names: namesOf(told, t) })
            : t('organizer.aiAssistant.readable.lockToldNobody'),
          ...notToldLines(notTold, t),
          ...(dutiesNotPublic > 0
            ? [
                counted(dutiesNotPublic, t, {
                  one: 'organizer.aiAssistant.readable.lockDutiesNotPublicOne',
                  many: 'organizer.aiAssistant.readable.lockDutiesNotPublic',
                }),
              ]
            : []),
          t('organizer.aiAssistant.readable.lockNotTwice'),
          t('organizer.aiAssistant.readable.lockMovedMayGo'),
          ...(emptyPlaces > 0
            ? [
                counted(emptyPlaces, t, {
                  one: 'organizer.aiAssistant.readable.lockEmptyOne',
                  many: 'organizer.aiAssistant.readable.lockEmpty',
                }),
              ]
            : []),
        ]}
      />
    </>
  );
}

/** Claude's draft that unlocks the referees: nobody is told. */
export function UnlockLines({ action }: { action: ReadableUnlockDraft }) {
  const { t } = useI18n();
  return (
    <>
      {t('organizer.aiAssistant.readable.unlock', countsOf(action, t))}
      <DetailList
        lines={[
          t('organizer.aiAssistant.readable.unlockToldNobody'),
          t('organizer.aiAssistant.readable.unlockNoAlert'),
        ]}
      />
    </>
  );
}

/** What the Apply of a lock did: the referees are locked, and some messages may not have gone out. */
export function LockReportLines({ lock }: { lock: NonNullable<DraftReport['lock']> }) {
  const { t } = useI18n();
  return (
    <div role="status" className="text-sm text-foreground">
      {t('organizer.aiAssistant.peopleReport.locked')}
      <DetailList
        lines={
          lock.notTold > 0
            ? [
                counted(lock.notTold, t, {
                  one: 'organizer.aiAssistant.peopleReport.lockNotToldOne',
                  many: 'organizer.aiAssistant.peopleReport.lockNotTold',
                }),
              ]
            : []
        }
      />
    </div>
  );
}
