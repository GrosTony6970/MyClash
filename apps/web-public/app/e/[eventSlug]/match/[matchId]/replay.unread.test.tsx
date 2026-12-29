// @vitest-environment jsdom
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { button, click, open, page, settle, wait, world } from './replay-page.fixtures';

/**
 * A finished bout whose cards the server page could not read. A card changes the line and the story, so nothing
 * is played or sent before they are there: Try again brings both buttons.
 */
vi.mock('../../../../../src/lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));
vi.mock('../../../../../src/lib/supabase', () => ({ supabase: { channel: vi.fn() } }));
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => null,
}));

it('a bout whose cards were not read has no Play and no picture, until they come', async () => {
  world.cards = null;
  vi.stubGlobal('fetch', async (url: string) =>
    Response.json(
      url.endsWith('/m-1') ? world.row : url.endsWith('/exchanges') ? world.exchanges : [],
    ),
  );
  await open();
  expect(page().textContent).toContain('This part could not load.');
  expect(page().querySelector('svg[role="img"]')).not.toBeNull();
  expect(button('Play')).toBeUndefined();
  expect(page().textContent).not.toContain('the picture');

  await click(button('Try again')!);
  await act(async () => {});
  await settle();
  await wait(100);
  expect(button('Play')).toBeDefined();
  vi.unstubAllGlobals();
});
