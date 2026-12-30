import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { EMPTY_TARGETS, type TargetValueStats } from './stats-data';
import { StatsView } from './StatsView';

it('shares the exchanges of a team Tournament, which has no Fighter row', () => {
  const html = renderToStaticMarkup(
    <StatsView
      overview={{
        tournamentId: 't-1',
        participantCount: 12,
        matchCount: 6,
        exchangeCount: 200,
        cleanCount: 120,
        afterblowCount: 40,
        doublesCount: 20,
        doublesPercent: 10,
        clubCount: 3,
        topFighters: [],
      }}
      fighters={[]}
      afterblow={{ valuation: null, fixedValue: null }}
      targets={EMPTY_TARGETS}
      colorToken={null}
      t={((key: string) => key) as never}
    />,
  );
  expect(html).toContain('exchangeClean 60%');
  expect(html).toContain('exchangeAfterblow 20%');
  expect(html).toContain('exchangeDouble 10%');
});

const withTargets = (byTarget: TargetValueStats['byTarget']) =>
  renderToStaticMarkup(
    <StatsView
      overview={null}
      fighters={[]}
      afterblow={{ valuation: null, fixedValue: null }}
      targets={{ ...EMPTY_TARGETS, byTarget }}
      colorToken={null}
      t={((key: string) => key) as never}
    />,
  );

it('lists the clean hits by target, and no such part when no hit names one', () => {
  const html = withTargets([
    { target: 'Head', cleanHits: 3, hunters: [{ personId: 'p1', name: 'Anna', cleanHits: 3 }] },
  ]);
  expect(html).toContain('common.targetHits.title');
  expect(html).toContain('Head');
  expect(withTargets([])).not.toContain('common.targetHits.title');
});
