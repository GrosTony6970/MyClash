import { createTranslator, messages, SUPPORTED_LOCALES, type Locale } from '@myclash/i18n';

/**
 * The name a Team draw stores, "Team 3" or "Équipe 3": in the language of the organiser who drew
 * (ruling 1425). The name is stored once, so it stays in that language for every later reader,
 * until someone renames the team.
 *
 * The key is written whole, as one literal: the i18n sweep reads this directory as text. No other
 * key may be named here.
 */
const TEMPLATE = 'organizer.teams.draw.teamName';

export function drawnTeamName(locale: Locale, n: number): string {
  return createTranslator(messages[locale])(TEMPLATE, { n });
}

/**
 * The N of a name a draw makes in ANY language, or 0: a French draw after an English one goes on
 * from the highest "Team N", so no two drawn teams share a number. Read case-insensitively, as
 * `teams_tournament_name_key` compares names.
 */
export function drawnTeamNumber(name: string): number {
  const held = name.trim().toLowerCase();
  for (const locale of SUPPORTED_LOCALES) {
    const [before = '', after = ''] = createTranslator(messages[locale])(TEMPLATE)
      .toLowerCase()
      .split('{n}');
    if (!held.startsWith(before) || !held.endsWith(after)) continue;
    const digits = held.slice(before.length, held.length - after.length).trim();
    if (/^\d+$/.test(digits)) return Number(digits);
  }
  return 0;
}
