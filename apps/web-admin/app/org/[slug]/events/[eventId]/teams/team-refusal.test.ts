import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { describe, expect, it } from 'vitest';
import { teamRefusal } from './team-refusal';

/**
 * "Draw teams"' refusals (multi-weapon slice 5), worded in the reader's language: the 409s by
 * `details.reason`, the 400 by its top-level `code`. Never the API's English line.
 */
const failure = (status: number, code: string | null, details: Record<string, unknown> | null) =>
  ({
    ok: false,
    kind: 'http',
    status,
    detail: 'An English reason the screen must not show.',
    code,
    details,
    validationErrors: null,
  }) as unknown as ApiFailure;

const CASES = [
  {
    answer: failure(409, 'CONFLICT', { reason: 'team_draw_drawn' }),
    en: 'The Pools or the bracket of this tournament are drawn: teams can no longer be drawn.',
    fr: 'Les poules ou le tableau de ce tournoi sont tirés : on ne peut plus tirer les équipes.',
  },
  {
    answer: failure(409, 'CONFLICT', { reason: 'team_draw_full', params: { cap: 6 } }),
    en: 'These teams do not fit under the maximum number of teams of this tournament.',
    fr: "Ces équipes dépassent le nombre maximum d'équipes de ce tournoi.",
  },
  {
    answer: failure(400, 'team_draw_too_few', null),
    en: 'The people ticked make no whole team.',
    fr: 'Les personnes cochées ne forment aucune équipe entière.',
  },
];

describe('teamRefusal: Team draw', () => {
  it.each(CASES)('words $en in English and in French', ({ answer, en, fr }) => {
    for (const [locale, said] of [
      ['en', en],
      ['fr', fr],
    ] as const) {
      const t = createTranslator(getMessages(locale));
      expect(teamRefusal(answer, t, 'fallback')).toBe(said);
    }
  });
});
