import {
  isKnownStatus,
  statusLabelKey,
  type EventStatus,
  type OrgMemberRole,
  type RegistrationStatus,
  type StatusLabelDomain,
  type StatusOf,
  type WorkshopSessionStatus,
} from '@myclash/types/word-keys';

/**
 * The one word for each state of each domain, in every app (quick win X1, operator ruling
 * 2026-10-14). A screen asks for the KEY and words it with its own `t`: packages/ui never
 * translates by itself, and must not import a message tree. The keys themselves are data in
 * `@myclash/types/word-keys` (ruling 1141: the API words the same states); this file re-exports
 * them so every caller of `@myclash/ui` stays as it was.
 */
export { isKnownStatus, statusLabelKey };
export type {
  EventStatus,
  OrgMemberRole,
  RegistrationStatus,
  StatusLabelDomain,
  StatusOf,
  WorkshopSessionStatus,
};

/**
 * The word of a state read as a plain string (an API row). A value the domain does not know (a
 * state the database gained after this build) is shown as it is: the maps are pinned to the
 * column's CHECK list by their tests, so only a new state can reach this branch.
 */
export function statusLabel(
  domain: StatusLabelDomain,
  status: string,
  t: (key: string) => string,
): string {
  return isKnownStatus(domain, status) ? t(statusLabelKey(domain, status)) : status;
}
