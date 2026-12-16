import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { OverBlockNotice, type OverBlock } from './OverBlockNotice';

/**
 * S4, ruling 76: Marie draws her Pools; their bouts need 25 minutes more than the Pools block of
 * her programme. The page says so, with the way to the programme. Nothing was refused.
 */
vi.mock('next/navigation', () => ({ useParams: () => ({ slug: 'club', eventId: 'ev1' }) }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function draw(overBlock: OverBlock, locale: 'en' | 'fr' = 'en') {
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <OverBlockNotice overBlock={overBlock} />
      </I18nProvider>,
    );
  });
}

describe('the warning at the draw', () => {
  it('says how many minutes more, with a link to the programme', async () => {
    await draw({ minutes: 25 });
    expect(container.textContent).toBe(
      'These bouts need 25 more minutes than their programme block. Open the programme',
    );
    expect(container.querySelector('a')?.getAttribute('href')).toBe(
      '/org/club/events/ev1/schedule',
    );
  });

  it('and in French', async () => {
    await draw({ minutes: 25 }, 'fr');
    expect(container.textContent).toBe(
      'Ces combats demandent 25 minutes de plus que leur bloc du programme. Ouvrir le programme',
    );
  });

  it('says nothing when the bouts fit or there is no block', async () => {
    await draw(null);
    expect(container.textContent).toBe('');
  });
});
