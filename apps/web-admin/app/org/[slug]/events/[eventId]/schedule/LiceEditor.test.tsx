import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { LiceEditor } from './LiceEditor';

vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));

/** "Piste 2" stands in the Hall. Nobody could rename a piste once it was made, or change its colour. */
const PISTE = {
  id: 'l-2',
  name: 'Piste 2',
  color_hex: '#112233',
  venues: { id: 'v-1', name: 'Hall' },
  venue_areas: null,
};
let root: Root;
let sent: unknown[];
const onClose = vi.fn();
const onSaved = vi.fn();
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  sent = [];
  onClose.mockClear();
  onSaved.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== 'PATCH') return json([{ id: 'v-1', name: 'Hall', venue_areas: [] }]);
      sent.push([new URL(url).pathname, JSON.parse(String(init.body))]);
      return json({});
    }),
  );
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <LiceEditor eventId="ev1" lice={PISTE} onClose={onClose} onSaved={onSaved} />
      </I18nProvider>,
    );
  });
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const field = (kind: string) =>
  document.body.querySelector<HTMLInputElement>(`input[type="${kind}"]`)!;
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const saveButton = () =>
  [...document.body.querySelectorAll('button')].find((button) => button.textContent === 'Save')!;
const save = () => act(async () => saveButton().click());

describe('the window of a piste', () => {
  it('opens on its name and its colour, and saves what changed, no more', async () => {
    expect(field('text').value).toBe('Piste 2');
    expect(field('color').value).toBe('#112233');
    type(field('text'), ' Main piste ');
    await save();
    // The venue is not sent: another organiser can have moved the piste meanwhile.
    expect(sent).toEqual([['/api/v1/lices/l-2', { name: 'Main piste' }]]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('saves a new colour', async () => {
    type(field('color'), '#445566');
    await save();
    expect(sent).toEqual([['/api/v1/lices/l-2', { colorHex: '#445566' }]]);
  });

  it('takes the piste out of its venue', async () => {
    const venue = document.body.querySelector('select')!;
    act(() => {
      venue.value = '';
      venue.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await save();
    expect(sent).toEqual([['/api/v1/lices/l-2', { venueId: null, areaId: null }]]);
  });

  it('sends nothing when nothing changed, and saves no piste without a name', async () => {
    await save();
    expect(sent).toEqual([]);
    expect(onClose).toHaveBeenCalledTimes(1);
    type(field('text'), '  ');
    expect(saveButton().disabled).toBe(true);
  });
});
