import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { WeaponTargetStats } from './types';
import { WeaponPointStatsSection } from './WeaponPointStats';

const weapon = (name: string, byTarget: WeaponTargetStats['byTarget']): WeaponTargetStats => ({
  weapon: name,
  maxValue: 3,
  distribution: [{ value: 3, cleanHits: 4 }],
  hunters: [],
  byTarget,
});
const HEAD = { target: 'Head', cleanHits: 4, hunters: [] };
const drawn = (breakdown: WeaponTargetStats[]) =>
  renderToStaticMarkup(
    <WeaponPointStatsSection breakdown={breakdown} t={((key: string) => key) as never} />,
  );

it('gives a card of targets to the weapons whose hits name one, and to no other', () => {
  const html = drawn([weapon('sabre', [HEAD]), weapon('dagger', [])]);
  const [, targets] = html.split('common.targetHits.title');
  expect(targets).toContain('Head');
  // The part ends where the next one starts: the dagger has no card in it.
  expect(targets!.split('pointDistribution.title')[0]).not.toContain('dagger');
});

it('has no part for targets when no weapon has some', () => {
  expect(drawn([weapon('sabre', [])])).not.toContain('common.targetHits.title');
});
