import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { createTranslator, messages } from '@myclash/i18n';
import { HubReadFailed } from './EventHubChrome';

vi.mock('next/navigation', () => ({
  usePathname: () => '/me/events/open/workshops',
  useRouter: () => ({}),
}));
vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({ locale: 'fr', t: createTranslator(messages.fr) }),
}));

const draw = (signedOut: boolean) =>
  renderToStaticMarkup(createElement(HubReadFailed, { onRetry: () => undefined, signedOut }));

it('offers the sign-in, back to this page, when the login ended: a Retry would fail for ever', () => {
  expect(draw(true)).toContain('Votre session est terminée.');
  expect(draw(true)).toContain(`/login?next=${encodeURIComponent('/me/events/open/workshops')}`);
  expect(draw(true)).not.toContain('<button');
});

it('offers the Retry when the read failed', () => {
  expect(draw(false)).toContain('<button');
  expect(draw(false)).not.toContain('/login');
});
