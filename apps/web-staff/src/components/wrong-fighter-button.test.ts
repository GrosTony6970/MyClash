/**
 * The halt's button of a team side (slice 6 B3; ruling 1309): "Wrong Fighter" on a series of
 * duels, "Change fighter" on any other bout (a relay, a best-of relay), as before. web-staff has
 * no React test setup: the button is drawn on the server renderer with the words stood in.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { bestOfPlan, type SeriesPlan } from '@myclash/types';
import { describe, expect, it, vi } from 'vitest';
import { ChangeFighterButton, fighterButtonLabel, fighterButtonLive } from './ChangeFighterButton';

vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values ? `${key}(${Object.values(values).join(',')})` : key,
  }),
}));

const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

/** The button of Lyon's side on a bout of this plan, as `MatchView` draws it. */
const buttonOn = (plan: SeriesPlan) =>
  renderToStaticMarkup(
    createElement(ChangeFighterButton, {
      teamName: 'Lyon',
      live: true,
      due: false,
      label: fighterButtonLabel(plan),
      onTap: () => undefined,
    }),
  );

describe('the halt’s button of a team side', () => {
  it('a series of duels: "Wrong Fighter", named for its team', () => {
    const button = buttonOn({ rounds: 3, fightAll: true, extra: false, duels: true });

    expect(button).toContain('>pad.duel.wrongFighter</button>');
    expect(button).toContain('aria-label="pad.duel.wrongFighterFor(Lyon)"');
    expect(button).not.toContain('pad.changeFighter');
  });

  it('a relay, and a best-of relay: "Change fighter", as before', () => {
    for (const plan of [bestOfPlan(1), bestOfPlan(3)]) {
      const button = buttonOn(plan);
      expect(button).toContain('>pad.changeFighter.button</button>');
      expect(button).toContain('aria-label="pad.changeFighter.buttonFor(Lyon)"');
    }
  });

  it('the bout screen hands the button the words of its own plan', () => {
    const view = readFileSync(join(__dirname, 'MatchView.tsx'), 'utf8');

    expect(view).toContain('label={fighterButtonLabel(plan)}');
    expect(view).toContain('live={fighterButtonLive(changeLive, plan, series.awaitingStart)}');
  });

  it('a series of duels: off at the break after a duel (race 6b-5); any other bout as before', () => {
    const duels = { rounds: 3, fightAll: true, extra: false, duels: true };
    expect(fighterButtonLive(true, duels, true)).toBe(false);
    expect(fighterButtonLive(true, duels, false)).toBe(true);
    expect(fighterButtonLive(false, duels, false)).toBe(false);
    // A relay's break: `changeFighterLive` alone, as before.
    expect(fighterButtonLive(true, bestOfPlan(3), true)).toBe(true);
    expect(fighterButtonLive(false, bestOfPlan(3), true)).toBe(false);
  });

  it('says it in English and in French', () => {
    expect(en('pad.duel.wrongFighter')).toBe('Wrong Fighter');
    expect(fr('pad.duel.wrongFighterFor', { team: 'Lyon' })).toBe('Mauvais combattant pour Lyon');
    expect(en('pad.duel.wrongFighterTitle', { team: 'Lyon', n: 2 })).toBe(
      'Wrong Fighter · Lyon · duel 2',
    );
    expect(fr('pad.duel.wrongFighterExtraTitle', { team: 'Lyon' })).toBe(
      'Mauvais combattant · Lyon · duel supplémentaire',
    );
    expect(fr('pad.duel.wrongFighterHelp')).toBe(
      "Seulement un membre qui n'a pas encore combattu.",
    );
  });
});
