/**
 * The words for the one referee checker's reasons (ADR-016), for every screen.
 *
 * The checker says WHY by code; each surface — the picker, the referee workspace's
 * conflict list, the schedule board's two banners, the Pools page, the API's MCP tools —
 * used to word its own list of reasons, and they disagreed. They all come here now.
 *
 * A `switch` of literal `t()` calls, not a lookup by template: the i18n sweep resolves
 * keys it can read at the call site, and a template would whitelist every key under the
 * prefix without proving one resolves. The switch is exhaustive — a code the checker adds
 * is a compile error here until it has words (`referee-reasons.test.ts` checks EN + FR).
 *
 * The translator is a parameter: this package takes no i18n dependency. Types only from
 * the checker: nothing here ships its logic to a bundle.
 */
import type { EmptySlotReason } from './referee-assigner-types';
import type { RefereeReasonCode } from './referee-checker';

/** A checker code, or the picker's own: no skill this slot allows, or in another place already. */
export type RefereeReasonTextCode = RefereeReasonCode | 'missing_qualification' | 'other_place';

export type Translate = (key: string, values?: Record<string, string>) => string;

/** One reason, said after the person's name. `against` is the data name it clashes with. */
export function refereeReasonText(
  t: Translate,
  code: RefereeReasonTextCode,
  against: string,
): string {
  const v = { against };
  switch (code) {
    case 'own_match':
      return t('organizer.refereeBoard.reasons.own_match', v);
    case 'fights_overlap':
      return t('organizer.refereeBoard.reasons.fights_overlap', v);
    case 'referees_overlap':
      return t('organizer.refereeBoard.reasons.referees_overlap', v);
    case 'teaches_overlap':
      return t('organizer.refereeBoard.reasons.teaches_overlap', v);
    case 'outside_availability':
      return t('organizer.refereeBoard.reasons.outside_availability');
    case 'two_pistes':
      return t('organizer.refereeBoard.reasons.two_pistes');
    case 'own_pool':
      return t('organizer.refereeBoard.reasons.own_pool', v);
    case 'own_pool_span':
      return t('organizer.refereeBoard.reasons.own_pool_span', v);
    case 'two_roles':
      return t('organizer.refereeBoard.reasons.two_roles', v);
    case 'attends_overlap':
      return t('organizer.refereeBoard.reasons.attends_overlap', v);
    case 'rest':
      return t('organizer.refereeBoard.reasons.rest', v);
    case 'cap':
      // `against` is the day's bout total with this duty (ADR-019).
      return t('organizer.refereeBoard.reasons.cap', v);
    case 'missing_qualification':
      return t('organizer.refereeBoard.reasons.missing_qualification');
    case 'other_place':
      return t('organizer.refereeBoard.reasons.other_place');
  }
}

/**
 * Why auto-assign left a place empty. The engine answers with its two seat rules or with the checker's
 * codes, each of which refused at least one qualified referee: so nobody is named, and nothing it is
 * against. A code it does not know is given back as it is, so that a new one shows up in QA rather than as
 * nothing.
 */
export function emptyPlaceText(t: Translate, code: string): string {
  switch (code as EmptySlotReason) {
    case 'no_qualified_users':
      return t('organizer.refereesPage.unassignedReasons.no_qualified_users');
    case 'all_qualified_already_seated':
      return t('organizer.refereesPage.unassignedReasons.all_qualified_already_seated');
    case 'own_match':
      return t('organizer.refereesPage.unassignedReasons.own_match');
    case 'fights_overlap':
      return t('organizer.refereesPage.unassignedReasons.fights_overlap');
    case 'referees_overlap':
      return t('organizer.refereesPage.unassignedReasons.referees_overlap');
    case 'teaches_overlap':
      return t('organizer.refereesPage.unassignedReasons.teaches_overlap');
    case 'outside_availability':
      return t('organizer.refereesPage.unassignedReasons.outside_availability');
    case 'two_pistes':
      return t('organizer.refereesPage.unassignedReasons.two_pistes');
    case 'own_pool':
      return t('organizer.refereesPage.unassignedReasons.own_pool');
    case 'own_pool_span':
      return t('organizer.refereesPage.unassignedReasons.own_pool_span');
    case 'two_roles':
      return t('organizer.refereesPage.unassignedReasons.two_roles');
    case 'attends_overlap':
      return t('organizer.refereesPage.unassignedReasons.attends_overlap');
    case 'rest':
      return t('organizer.refereesPage.unassignedReasons.rest');
    case 'cap':
      return t('organizer.refereesPage.unassignedReasons.cap');
    default:
      return code;
  }
}

/** A reason as the checker hands it: a code and what it is against (null for availability). */
export interface RefereeReasonLike {
  code: RefereeReasonTextCode;
  against?: { label: string } | null;
  /** The label a picker or stored reason carries instead of an `against`. */
  label?: string;
}

/** Several reasons, as one line. */
export function refereeReasonsText(t: Translate, reasons: readonly RefereeReasonLike[]): string {
  return reasons
    .map((r) => refereeReasonText(t, r.code, r.against?.label ?? r.label ?? ''))
    .join('; ');
}
