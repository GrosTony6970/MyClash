'use client';

import type {
  DraftReport,
  ReadableAutoAssignDraft,
  ReadableCrewPlace,
  ReadableDraftAction,
  ReadableLockDraft,
  ReadablePerson,
  ReadablePoolCrewDraft,
  ReadableRefereeChange,
  ReadableRefereeDay,
  ReadableRosterDraft,
  ReadableUnlockDraft,
  ReportedPlace,
} from '@myclash/types';
import { useI18n, type Translator } from '@myclash/next-i18n/client';
import {
  refereeReasonText,
  type RefereeReasonTextCode,
} from '@myclash/rulesets/scheduling/referee-reason-text';
import { formatInZone, localeToBcp47 } from '@myclash/time';
import { counted, DetailList, namesOf } from './PeopleDraftLines';
import { AutoAssignLines, LockLines, UnlockLines } from './RefereePlanDraftLines';

/**
 * Claude's drafts of the Event's referees (slice S8): the referee list, the referees of a Pool, the plan of
 * auto-assign, the lock and the unlock.
 */
export type RefereeDraft =
  | ReadableRosterDraft
  | ReadablePoolCrewDraft
  | ReadableAutoAssignDraft
  | ReadableLockDraft
  | ReadableUnlockDraft;
const REFEREE_KINDS: ReadonlySet<string> = new Set<RefereeDraft['kind']>([
  'update_referees',
  'set_pool_crew',
  'auto_assign_referees',
  'lock_referee_plan',
  'unlock_referee_plan',
]);
export const isRefereeDraft = (action: ReadableDraftAction): action is RefereeDraft =>
  REFEREE_KINDS.has(action.kind);

/** A day of the Event: a calendar day, the same in every zone. */
const DAY: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' };

/** "Sat 14 Mar, 09:00 to 16:00"; no day at all is every day. */
function daysWords(days: readonly ReadableRefereeDay[], t: Translator, bcp47: string): string {
  if (days.length === 0) return t('organizer.aiAssistant.readable.refereeEveryDay');
  return days
    .map(({ date, from, to }) => {
      const day = formatInZone(date, 'UTC', DAY, bcp47) || date;
      return from && to
        ? t('organizer.aiAssistant.readable.refereeDayHours', { day, from, to })
        : day;
    })
    .join(' · ');
}

/** What the draft does for one person: one line for each thing that changes. */
function changeLines(change: ReadableRefereeChange, t: Translator, bcp47: string): string[] {
  const { added, roles, rolesHeld, days } = change;
  const name = namesOf([change], t);
  const given = { name, roles: roles.join(', ') };
  const outside = days?.dutiesOutside ?? 0;
  return [
    ...(added ? [t('organizer.aiAssistant.readable.refereeAdded', { name })] : []),
    ...(rolesHeld.length > 0
      ? [
          t('organizer.aiAssistant.readable.refereeRolesHeld', {
            name,
            roles: rolesHeld.join(', '),
          }),
        ]
      : []),
    ...(roles.length > 0 ? [t('organizer.aiAssistant.readable.refereeRoles', given)] : []),
    ...(days
      ? [
          t('organizer.aiAssistant.readable.refereeDays', {
            name,
            before: daysWords(days.before, t, bcp47),
            after: daysWords(days.after, t, bcp47),
          }),
        ]
      : []),
    ...(outside > 0
      ? [
          outside === 1
            ? t('organizer.aiAssistant.readable.refereeOutsideOne', { name })
            : t('organizer.aiAssistant.readable.refereeOutside', { name, count: outside }),
        ]
      : []),
  ];
}

/** Who leaves the list, and how many assignments go with them. */
function offLine({ duties, ...person }: ReadableRosterDraft['off'][number], t: Translator): string {
  const name = namesOf([person], t);
  if (duties === 0) return t('organizer.aiAssistant.readable.refereeOff', { name });
  return duties === 1
    ? t('organizer.aiAssistant.readable.refereeOffDutiesOne', { name })
    : t('organizer.aiAssistant.readable.refereeOffDuties', { name, count: duties });
}

/**
 * Claude's draft of the Event's referee list (slice S8, ruling 1063): person by person, who comes and
 * with which roles, whose days change, who leaves and with how many assignments. Never a rating.
 */
function RosterLines({ action }: { action: ReadableRosterDraft }) {
  const { t, locale } = useI18n();
  const { changes, off, unchanged } = action;
  const bcp47 = localeToBcp47(locale);
  return (
    <>
      {counted(changes.length + off.length, t, {
        one: 'organizer.aiAssistant.readable.refereeListOne',
        many: 'organizer.aiAssistant.readable.refereeList',
      })}
      <DetailList
        lines={[
          ...changes.flatMap((change) => changeLines(change, t, bcp47)),
          ...off.map((person) => offLine(person, t)),
          ...(changes.some(({ added }) => added)
            ? [t('organizer.aiAssistant.readable.refereeMarked')]
            : []),
          ...(unchanged.length > 0
            ? [t('organizer.aiAssistant.readable.refereeAsAsked', { names: namesOf(unchanged, t) })]
            : []),
        ]}
      />
    </>
  );
}

const roleOf = ({ role }: { role?: string | undefined }, t: Translator) =>
  role ?? t('organizer.aiAssistant.readable.crewRoleNoName');
const refereeOf = (referee: ReportedPlace['referee'], t: Translator) =>
  referee
    ? namesOf([referee as ReadablePerson], t)
    : t('organizer.aiAssistant.readable.crewNobody');

/** "Déclarant: Marc Roux, Table: nobody". */
const placesWords = (places: readonly ReportedPlace[], t: Translator) =>
  places
    .map((place) =>
      t('organizer.aiAssistant.readable.crewPlace', {
        role: roleOf(place, t),
        referee: refereeOf(place.referee, t),
      }),
    )
    .join(', ');

/** Who goes from a place, each with how many of the Pool's bouts they had there. */
const leavingWords = (leaving: ReadableCrewPlace['leaving'], t: Translator) =>
  leaving
    .map(({ bouts, ...person }) => {
      const name = namesOf([person], t);
      // A Pool with no bout yet: its referee has none.
      if (bouts === 0) return name;
      return bouts === 1
        ? t('organizer.aiAssistant.readable.crewLeavingBoutsOne', { name })
        : t('organizer.aiAssistant.readable.crewLeavingBouts', { name, count: bouts });
    })
    .join(', ');

/** What one place changes: who comes and goes, whose bouts are left out, and where nobody is left. */
function placeLines(place: ReadableCrewPlace, t: Translator): string[] {
  const { leaving, own, nobodyOn, warnings } = place;
  const values = { role: roleOf(place, t), referee: refereeOf(place.referee, t) };
  const everywhere = nobodyOn === 'every bout';
  // A bout they fight that nobody keeps has its own line already.
  const alone = everywhere ? [] : nobodyOn.filter((code) => !own.some(({ bout }) => bout === code));
  return [
    t('organizer.aiAssistant.readable.crewPlace', values),
    ...(leaving.length > 0
      ? [
          t('organizer.aiAssistant.readable.crewLeaving', {
            ...values,
            names: leavingWords(leaving, t),
          }),
        ]
      : []),
    ...own.map(({ bout, keeps }) => {
      const code = bout ?? t('organizer.aiAssistant.readable.crewBoutNoName');
      return keeps.length > 0
        ? t('organizer.aiAssistant.readable.crewOwn', {
            ...values,
            bout: code,
            names: namesOf(keeps, t),
          })
        : t('organizer.aiAssistant.readable.crewOwnNobody', { ...values, bout: code });
    }),
    ...(everywhere ? [t('organizer.aiAssistant.readable.crewNobodyEvery', values)] : []),
    ...(alone.length > 0
      ? [
          t('organizer.aiAssistant.readable.crewNobodyOn', {
            ...values,
            bouts: alone.join(', '),
          }),
        ]
      : []),
    ...warnings.map(({ code, label }) =>
      t('organizer.aiAssistant.readable.crewWarning', {
        ...values,
        reason: refereeReasonText(t, code as RefereeReasonTextCode, label),
      }),
    ),
  ];
}

/**
 * Claude's draft of the referees of one Pool (slice S8, ruling 1063.5), place by place, in the order they
 * are written. A warning is what the referee checker would have the organiser confirm: Apply confirms it.
 */
function CrewLines({ action }: { action: ReadablePoolCrewDraft }) {
  const { t } = useI18n();
  const { tournament, pool, places, unchanged } = action;
  return (
    <>
      {t('organizer.aiAssistant.readable.crew', {
        pool: pool ?? t('organizer.aiAssistant.readable.roundPoolNoName'),
        tournament: tournament ?? t('organizer.aiAssistant.readable.tournamentNoName'),
      })}
      <DetailList
        lines={[
          ...places.flatMap((place) => placeLines(place, t)),
          ...(unchanged.length > 0
            ? [
                t('organizer.aiAssistant.readable.crewAsAsked', {
                  places: placesWords(unchanged, t),
                }),
              ]
            : []),
        ]}
      />
    </>
  );
}

/** A draft of the referees, in its own words. */
export function RefereeLines({ action }: { action: RefereeDraft }) {
  switch (action.kind) {
    case 'update_referees':
      return <RosterLines action={action} />;
    case 'set_pool_crew':
      return <CrewLines action={action} />;
    case 'auto_assign_referees':
      return <AutoAssignLines action={action} />;
    case 'lock_referee_plan':
      return <LockLines action={action} />;
    case 'unlock_referee_plan':
      return <UnlockLines action={action} />;
  }
}

/** What the Apply of a Pool's referees did: the places that stand, and those that do not. */
export function CrewReportLines({ crew }: { crew: NonNullable<DraftReport['crew']> }) {
  const { t } = useI18n();
  const { set, notSet } = crew;
  return (
    <div role="status" className="text-sm text-foreground">
      {t('organizer.aiAssistant.peopleReport.crewSet', { places: placesWords(set, t) })}
      <DetailList
        lines={
          notSet.length > 0
            ? [
                t('organizer.aiAssistant.peopleReport.crewNotSet', {
                  places: placesWords(notSet, t),
                }),
              ]
            : []
        }
      />
    </div>
  );
}
