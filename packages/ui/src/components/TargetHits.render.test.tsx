import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { TargetHits } from './TargetHits';

const t = (key: string, params?: Record<string, unknown>) => `${key} ${String(params?.['names'])}`;

it('gives each target its share of the hits that name one, and who hit it most', () => {
  const html = renderToStaticMarkup(
    <TargetHits
      rows={[
        {
          target: 'Head',
          cleanHits: 6,
          hunters: [
            { personId: 'p1', name: 'Anna', cleanHits: 4 },
            { personId: 'p2', name: 'Ben', cleanHits: 2 },
          ],
        },
        { target: 'Limb', cleanHits: 2, hunters: [{ personId: 'p2', name: 'Ben', cleanHits: 2 }] },
      ]}
      t={t as never}
    />,
  );
  expect(html).toContain('6 · 75%');
  expect(html).toContain('2 · 25%');
  expect(html).toContain('common.targetHits.most Anna (4), Ben (2)');
  expect(html.indexOf('Head')).toBeLessThan(html.indexOf('Limb'));
});
