import { createTranslator, messages } from '@myclash/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { PresentationShowProps } from '../types/presentation-slot';
import { PresentationShow } from './PresentationShow';

/**
 * The part that a TV mounts, at its first paint: before its own read, from the scoreboard's data. What
 * each step says is tested on `PresentationStage`, and the movement in a browser.
 */
const FINAL: PresentationShowProps['match'] = {
  id: 'final',
  status: 'scheduled',
  matchNumberLabel: null,
  redScore: 0,
  blueScore: 0,
  redSideId: 'reg-anna',
  blueSideId: 'reg-chloe',
  winnerSideId: null,
  redFighterName: 'Anna Verdier',
  blueFighterName: 'Chloé Marchand',
  redColour: null,
  blueColour: null,
  redLogoUrl: null,
  blueLogoUrl: null,
  redOnPiste: null,
  blueOnPiste: null,
  startedAt: null,
  endedAt: null,
  tournament: { name: 'Longsword Open' },
  roundToken: 'F',
  presentable: true,
};

const draw = (more: Partial<PresentationShowProps> = {}) =>
  renderToStaticMarkup(
    <PresentationShow
      match={FINAL}
      step={1}
      live
      mirror={false}
      names={{ red: 'Anna Verdier', blue: 'Chloé Marchand' }}
      connectionCue={null}
      apiBaseUrl="http://api.test"
      t={createTranslator(messages.en)}
      {...more}
    />,
  );

describe('PresentationShow', () => {
  it('draws nothing with no step: the scoreboard is on the screen', () => {
    expect(draw({ step: null })).toBe('');
  });

  it('names the Tournament and the round', () => {
    expect(draw()).toContain('>Longsword Open · Final<');
    expect(draw({ match: { ...FINAL, roundToken: 'SF' } })).toContain(
      '>Longsword Open · Semi Final<',
    );
  });

  // The two bouts of the last round have one round token.
  it('names the bout for third place by its own name, never "Final"', () => {
    const bronze = draw({ match: { ...FINAL, bronzeBout: true } });
    expect(bronze).toContain('>Longsword Open · Bronze Match<');
    expect(bronze).not.toContain('Final');
  });

  it('plays the first step on a TV that was on, and not on one that was loaded', () => {
    expect(draw({ live: true })).toContain('motion-present-left');
    expect(draw({ live: false })).not.toContain('motion-present');
  });
});
