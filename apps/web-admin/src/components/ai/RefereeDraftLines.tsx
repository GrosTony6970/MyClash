'use client';

import type {
  ReadableRefereeChange,
  ReadableRefereeDay,
  ReadableRosterDraft,
} from '@myclash/types';
import { useI18n, type Translator } from '@myclash/next-i18n/client';
import { formatInZone, localeToBcp47 } from '@myclash/time';
import { counted, DetailList, namesOf } from './PeopleDraftLines';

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
export function RosterLines({ action }: { action: ReadableRosterDraft }) {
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
