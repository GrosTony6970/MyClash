/**
 * One referee line of a public card: the Pool or the bracket slot, the role, and the name it shows. It
 * says which line is the reader's own ("You"): two people may hold one role there, and the public
 * pages carry no id of a referee.
 */
export const refereeRowKey = (placeId: string, role: string | null, name: string | null): string =>
  `${placeId}::${role ?? ''}::${name ?? ''}`;
