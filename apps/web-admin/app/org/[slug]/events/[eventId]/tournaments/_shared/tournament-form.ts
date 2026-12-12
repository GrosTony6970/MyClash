/**
 * The Tournament form (`TournamentFields`) as a Tournament row fills it, and as the wizard's first
 * step and the settings Tournament tab send it. Its rules are on Match rules.
 */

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

/** The form of a Tournament row, and its entrants: above zero the kind is fixed. */
export function tournamentFormOf(row: Record<string, unknown>): {
  form: TournamentFieldsValue;
  entrantCount: number;
} {
  const { kind, teamDefaultSize, blindLineUp, entrantCount } = kindOfRow(row);
  return {
    entrantCount,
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
 * sends no waitlist cap (`bodyForKind`); the kind is sent only when it differs from `storedKind`,
 * the kind as last read or saved.
 */
export function tournamentSaveBody(
  form: TournamentFieldsValue,
  storedKind: EntrantKind,
): Record<string, unknown> {
  const { name, weapon, color, maxParticipants, maxWaitlist } = form;
  const fields = { name: name.trim(), weapon, color, maxParticipants, maxWaitlist };
  return bodyForKind(fields, form.entrantKind, teamOf(form), storedKind);
}

/**
 * The wizard's create: what is set, its link name, and the step it completes. No ruleset and no
 * penalty list: the server gives the standard ruleset, and the Event's penalty list applies
 * (decisions 20, 21). The third step picks both.
 */
export function tournamentCreateBody(
  form: TournamentFieldsValue,
  slug: string,
): Record<string, unknown> {
  const { weapon, color, maxParticipants, maxWaitlist } = form;
  const set = Object.fromEntries(
    Object.entries({ weapon, color, maxParticipants, maxWaitlist }).filter(([, v]) => v !== null),
  );
  const fields = { name: form.name.trim(), slug, ...set, wizardStep: 1 };
  return bodyForKind(fields, form.entrantKind, teamOf(form), 'individual');
}
