/**
 * Case and accents folded away, so `declarant` finds `Déclarant`: the fold names are compared
 * through when a person types one (a club, a ruleset name, a piste). The MCP tools ask it, and so
 * does the draft engine's piste-name check (`lices/lice-by-name.ts`), which may import nothing of
 * the MCP server.
 */
export const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLocaleLowerCase();
