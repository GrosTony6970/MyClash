import { spellOutLetters } from '@myclash/types';

/**
 * Case and accents folded away, and œ æ ø ł ß spelled out (the slug's table), so `declarant` finds
 * `Déclarant` and `soren` finds `Søren`: the fold names are compared
 * through when a person types one (a club, a ruleset name, a piste). The MCP tools ask it, so do
 * the draft engine's piste-name check (`lices/lice-by-name.ts`), which may import nothing of the
 * MCP server, and the platform admin's Users search.
 */
export const fold = (text: string) =>
  spellOutLetters(
    text
      .normalize('NFD')
      .replace(/\p{M}+/gu, '')
      .toLocaleLowerCase(),
  );
