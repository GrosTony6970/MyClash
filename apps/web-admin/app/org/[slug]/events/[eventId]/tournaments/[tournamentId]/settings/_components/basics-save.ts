import { bodyForKind, type EntrantKind } from '../../../_shared/entrant-kind';
import type { TournamentFieldsValue } from '../../../_shared/TournamentFields';

/** The Tournament tab's form: the shared Tournament fields. Its rules are on Match rules. */
export type TournamentBasics = TournamentFieldsValue;

/**
 * The Save's body. A team Tournament sends no waitlist cap (`bodyForKind`); the kind is sent only
 * when it differs from `storedKind`, the kind as last read or saved.
 */
export function saveBody(data: TournamentBasics, storedKind: EntrantKind): Record<string, unknown> {
  const fields = {
    // Send null (not undefined) so selecting "None" actually clears the
    // weapon — the DTO is nullish and the service maps null to a clear.
    name: data.name,
    weapon: data.weapon,
    color: data.color,
    maxParticipants: data.maxParticipants,
    maxWaitlist: data.maxWaitlist,
  };
  const team = { teamDefaultSize: data.teamDefaultSize, blindLineUp: data.blindLineUp };
  return bodyForKind(fields, data.entrantKind, team, storedKind);
}
