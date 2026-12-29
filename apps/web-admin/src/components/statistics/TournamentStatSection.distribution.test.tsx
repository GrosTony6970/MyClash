import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DistributionBar } from './TournamentStatSection';

it('shares the bar by the exchanges of the Tournament', () => {
  const html = renderToStaticMarkup(
    <DistributionBar
      summary={{ exchangeCount: 200, cleanCount: 120, afterblowCount: 40, doublesCount: 20 }}
      t={((key: string) => key) as never}
    />,
  );
  // Halved, the clean hits read 30%: a blow is on its striker's row alone.
  expect(html).toContain('distribution.clean 60%');
  expect(html).toContain('distribution.afterblow 20%');
  expect(html).toContain('distribution.double 10%');
});
