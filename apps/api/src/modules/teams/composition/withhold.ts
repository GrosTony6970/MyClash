import {
  isContactRuleKind,
  type TeamComposition,
  type TeamRuleFinding,
} from '@myclash/types/team-rules';
import type { TeamWire } from '@myclash/types/team-view';

/**
 * C12 at the Teams list's wire (slice 7b, Call 56): a finding of a contact kind (the women rule
 * names a gender, rulings 1259, 1267) reaches only a reader who may read contact fields.
 */

/** "May this reader read contact fields?", asked only when the answer changes the wire. */
export type ContactQuestion = () => Promise<boolean>;

const speaksOfContact = (finding: TeamRuleFinding) => isContactRuleKind(finding.kind);

/**
 * The composition as `contact` says this reader may read it. Without contact rights the contact
 * findings are taken out, and `withheld` says one of them was open (not met, not accepted). The
 * verdict stays the API's whole verdict: the chip still says "Missing data" or "Breaks a rule".
 */
export function compositionForReader(
  composition: TeamComposition | null,
  contact: boolean,
): TeamComposition | null {
  if (composition === null || contact) return composition;
  const removed = composition.findings.filter(speaksOfContact);
  if (removed.length === 0) return composition;
  const findings = composition.findings.filter((finding) => !speaksOfContact(finding));
  const open = removed.some((finding) => finding.status !== 'meets' && !finding.accepted);
  return open ? { ...composition, findings, withheld: true } : { ...composition, findings };
}

/**
 * The list as this reader may read it. The question is asked at most once, and only when a team
 * holds a contact finding: a list without one makes no read more than before 7b (the anti-goal;
 * the question reads `platform_roles` for every role below `editor`).
 */
export async function listForReader(
  wires: TeamWire[],
  contact: ContactQuestion,
): Promise<TeamWire[]> {
  if (!wires.some((wire) => wire.composition?.findings.some(speaksOfContact))) return wires;
  const may = await contact();
  return wires.map((wire) => ({
    ...wire,
    composition: compositionForReader(wire.composition, may),
  }));
}
