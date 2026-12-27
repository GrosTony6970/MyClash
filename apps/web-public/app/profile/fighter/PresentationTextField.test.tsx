// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../../../src/i18n/I18nProvider';
import {
  answer,
  closeProfile,
  DASHBOARD,
  dashboardOf,
  openProfile,
  press,
  profileOf,
  SAVE,
  settled,
  type,
} from './fighter-profile-page.fixtures';
import { PresentationTextField } from './PresentationTextField';

/** The Fighter's short text for the big screen, on her profile page (ruling 1825). */

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function Form({ start }: { start: string }) {
  const [value, setValue] = useState(start);
  return <PresentationTextField value={value} onChange={setValue} />;
}

function open(start = '', locale: 'en' | 'fr' = 'en') {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <I18nProvider locale={locale}>
        <Form start={start} />
      </I18nProvider>,
    ),
  );
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
});

const labelled = (label: string) => {
  const found = [...document.body.querySelectorAll('label')].find((l) => l.textContent === label);
  return document.getElementById(found?.htmlFor ?? '') as HTMLInputElement;
};
const box = () => labelled('Text for the big screen');
/** What a screen reader says of the box after its name, in order. */
const described = (input: HTMLInputElement) =>
  (input.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent);

function paste(input: HTMLInputElement, text: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { getData: () => text } });
  act(() => void input.dispatchEvent(event));
  return event;
}

describe('the field', () => {
  it('says where the text shows, who may change it, and how much is left', () => {
    open('Never late.');
    expect(box().value).toBe('Never late.');
    expect(described(box())).toEqual([
      'Shown in the hall when the referee presents you before a final. An organiser can change it.',
      'Characters left: 69',
    ]);
  });

  it('is in French, with the page’s "vous"', () => {
    open('', 'fr');
    expect(described(labelled('Texte pour le grand écran'))).toEqual([
      "Affiché dans la salle quand l'arbitre vous présente avant une finale. Un organisateur peut le changer.",
      'Caractères restants : 80',
    ]);
  });

  it('stops at 80 characters, and counts as she types', () => {
    open();
    expect(box().maxLength).toBe(80);
    type(box(), 'a'.repeat(78));
    expect(described(box())[1]).toBe('Characters left: 2');
  });

  it('makes a space of a pasted line break, then hears the keys as before', () => {
    open('I am ');
    box().setSelectionRange(5, 5);
    const pasted = paste(box(), 'never\nlate.');
    expect(pasted.defaultPrevented).toBe(true);
    expect(box().value).toBe('I am never late.');
    expect(described(box())[1]).toBe('Characters left: 64');

    // Back to what it held before the paste: React must hear it.
    type(box(), 'I am ');
    expect(described(box())[1]).toBe('Characters left: 75');
  });

  it('leaves a paste of one line to the browser', () => {
    open();
    expect(paste(box(), 'Never late.').defaultPrevented).toBe(false);
  });
});

describe('on the profile page', () => {
  afterEach(() => closeProfile());

  /** Opens the page on this text, does `then`, saves, and gives back what was sent. */
  async function sentAfter(presentationText: string | null, then: () => void) {
    let sent: Record<string, unknown> = {};
    await openProfile({
      [DASHBOARD]: answer(200, dashboardOf({ presentationText })),
      [SAVE]: (body) => {
        sent = body;
        const saved = profileOf({ presentationText: (body['presentationText'] as string) || null });
        return new Response(JSON.stringify(saved), { status: 200 });
      },
    });
    then();
    await press('Save');
    await settled();
    return sent;
  }

  it('stands under the bio, filled with the stored text, and is saved with the form', async () => {
    const sent = await sentAfter('Never late.', () => {
      const bio = document.getElementById('fighter-profile-bio')!;
      expect(bio.compareDocumentPosition(box())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(box().value).toBe('Never late.');
      type(box(), 'Champion 2025.');
    });
    expect(sent).toMatchObject({ presentationText: 'Champion 2025.' });
    expect(box().value).toBe('Champion 2025.');
  });

  it('an emptied box is sent empty: the server clears the text', async () => {
    const sent = await sentAfter('Never late.', () => type(box(), ''));
    expect(sent).toHaveProperty('presentationText', '');
  });

  it('a save of another field sends the text back as it is', async () => {
    expect(await sentAfter('Never late.', () => undefined)).toMatchObject({
      presentationText: 'Never late.',
    });
  });
});
