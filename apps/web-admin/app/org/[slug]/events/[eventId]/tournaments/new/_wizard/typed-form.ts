/**
 * What typing in the wizard's first step does to the rest of the form: the name fills the link name
 * and, until the organiser picks one, the weapon.
 */

import type { TournamentFieldsValue } from '../../_shared/TournamentFields';
import { matchWeapon } from './weapon-match';

/** Letters, digits and single hyphens, as the API takes a link name. A hyphen may end it. */
const slugTyped = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 50);

/** A link name ready to send: no hyphen at either end. */
export const slugify = (text: string) => slugTyped(text).replace(/-+$/, '');

/**
 * `after` with what its change implies. A typed link name keeps its last hyphen: "sabre-" is
 * "sabre-open" half typed. `weapons` is null once the weapon was picked by hand.
 */
export function typedForm(
  before: TournamentFieldsValue,
  after: TournamentFieldsValue,
  weapons: readonly string[] | null,
): TournamentFieldsValue {
  if (after.slug !== before.slug) return { ...after, slug: slugTyped(after.slug) };
  if (after.name === before.name) return after;
  const weapon = weapons && matchWeapon(after.name, weapons);
  return { ...after, slug: slugify(after.name), weapon: weapon || after.weapon };
}
