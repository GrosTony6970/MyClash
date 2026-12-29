/**
 * The Tournament form (`TournamentFields`) as a Tournament row fills it, and as the wizard's first
 * step and the settings Tournament tab send it. Its rules are on Match rules.
 */

import type { PresentationFrom } from '@myclash/types/presentation';
import { formatOrDamaged, storedUses } from '@myclash/types/tournament-format';
import { bodyForKind, kindOfRow, type EntrantKind } from './entrant-kind';
import type { TournamentFieldsValue } from './TournamentFields';

/** A Tournament not made yet. */
export const NEW_TOURNAMENT: TournamentFieldsValue = {
  entrantKind: 'individual',
  teamDefaultSize: null,
  blindLineUp: false,
  name: '',
  slug: '',
  weapon: null,
  color: null,
  maxParticipants: null,
  maxWaitlist: null,
};

/** The settings tab's form: the wizard's fields, and one that the wizard does not have. */
export interface TournamentTabValue extends TournamentFieldsValue {
  /** Which bouts are presented on the big screen; null for a format with no bracket (ruling 1831). */
  presentationFrom: PresentationFrom | null;
}

/**
 * The form of a Tournament row, its entrants (above zero the kind is fixed), and which of its bouts
 * are presented on the big screen, which the settings tab alone adds to its form.
 */
export function tournamentFormOf(row: Record<string, unknown>): {
  form: TournamentFieldsValue;
  entrantCount: number;
  presentationFrom: PresentationFrom | null;
} {
  const { kind, teamDefaultSize, blindLineUp, entrantCount } = kindOfRow(row);
  const { bracket } = storedUses(formatOrDamaged(row['format_json']));
  return {
    entrantCount,
    presentationFrom: bracket ? (row['presentation_from'] as PresentationFrom) : null,
    form: {
      entrantKind: kind,
      teamDefaultSize,
      blindLineUp,
      name: row['name'] as string,
      slug: row['slug'] as string,
      weapon: (row['weapon'] as string | null) ?? null,
      color: (row['color'] as string | null) ?? null,
      maxParticipants: (row['max_participants'] as number | null) ?? null,
      maxWaitlist: (row['max_waitlist'] as number | null) ?? null,
    },
  };
}

const teamOf = ({ teamDefaultSize, blindLineUp }: TournamentFieldsValue) => ({
  teamDefaultSize,
  blindLineUp,
});

/**
 * A save's body. A null clears: the API reads an absent field as "unchanged". A team Tournament
 * sends no waitlist cap (`bodyForKind`). The kind, and which bouts are presented, are sent only when
 * they differ from the ones last read or saved: a stale tab does not take back a choice made elsewhere.
 */
export function tournamentSaveBody(
  form: TournamentFieldsValue & Partial<TournamentTabValue>,
  storedKind: EntrantKind,
  storedPresentation?: PresentationFrom | null,
): Record<string, unknown> {
  const { name, weapon, color, maxParticipants, maxWaitlist, presentationFrom } = form;
  const presentation = presentationFrom !== storedPresentation ? { presentationFrom } : {};
  const fields = {
    name: name.trim(),
    weapon,
    color,
    maxParticipants,
    maxWaitlist,
    ...presentation,
  };
  return bodyForKind(fields, form.entrantKind, teamOf(form), storedKind);
}

/** The Tournament a new one starts from (ruling 1886). */
export interface StartedFrom {
  id: string;
  /** Its kind: the server's default then. */
  kind: EntrantKind;
  /** It names its card rules. Else it follows its Event's, and the new one its own Event's. */
  ownCards: boolean;
}

/**
 * The wizard's create: what is set, its link name, and the step it completes. No ruleset and no
 * penalty list: the server gives the standard ruleset, and the Event's penalty list applies
 * (decisions 20, 21). The third step picks both. With `from`, the server copies its settings under
 * these: a cap the organiser cleared is sent as null, or the source's would come back.
 */
export function tournamentCreateBody(
  form: TournamentFieldsValue,
  slug: string,
  from: StartedFrom | null = null,
): Record<string, unknown> {
  const { weapon, color, maxParticipants, maxWaitlist } = form;
  const set = Object.fromEntries(
    Object.entries({ weapon, color, maxParticipants, maxWaitlist }).filter(([, v]) => v !== null),
  );
  const caps = from ? { maxParticipants, maxWaitlist, startFrom: from.id } : {};
  const fields = { name: form.name.trim(), slug, ...set, ...caps, wizardStep: 1 };
  return bodyForKind(fields, form.entrantKind, teamOf(form), from?.kind ?? 'individual');
}
