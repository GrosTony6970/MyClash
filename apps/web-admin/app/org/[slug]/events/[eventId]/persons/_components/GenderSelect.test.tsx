import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GenderCategory } from '@myclash/types/gender';
import { I18nProvider } from '@/i18n/I18nProvider';
import { type } from '../../archived-page.fixtures';
import { GenderSelect } from './GenderSelect';

/**
 * Marc sets the gender of an entry on the Person form (slice 7b, ruling 1224). Before 7b only a
 * CSV could. The select offers "not said" and the three values, worded in the reader's language
 * (ruling 1325): a French screen says « Femme », never the stored `woman`.
 */
let root: Root | undefined;
let container: HTMLDivElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

function open(locale: 'en' | 'fr', value: GenderCategory | '' = '') {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const onChange = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <I18nProvider locale={locale}>
        <GenderSelect value={value} onChange={onChange} />
      </I18nProvider>,
    ),
  );
  return onChange;
}

/** The select the label `name` points at, as a click on the label would focus it. */
const combobox = (name: string) => {
  const label = [...document.body.querySelectorAll('label')].find((l) => l.textContent === name);
  const control = label ? document.getElementById(label.htmlFor) : null;
  return control instanceof HTMLSelectElement ? control : null;
};
const options = (select: HTMLSelectElement) =>
  [...select.options].map((option) => [option.value, option.textContent]);

describe('the gender field of the Person form', () => {
  it('offers not said and the three values, in English', () => {
    open('en');
    const select = combobox('Gender')!;
    expect(options(select)).toEqual([
      ['', 'Not said'],
      ['woman', 'Woman'],
      ['man', 'Man'],
      ['other', 'Other'],
    ]);
    expect(select.value).toBe('');
    expect(document.body.textContent).toContain(
      'the organisers of this event and the MyClash platform team see it',
    );
  });

  it('offers them in French, never the stored word', () => {
    open('fr', 'woman');
    const select = combobox('Genre')!;
    expect(options(select)).toEqual([
      ['', 'Non précisé'],
      ['woman', 'Femme'],
      ['man', 'Homme'],
      ['other', 'Autre'],
    ]);
    expect(select.selectedOptions[0]!.textContent).toBe('Femme');
  });

  it('hands back the value chosen, and "" for not said', () => {
    const onChange = open('en', 'man');
    act(() => type(combobox('Gender')!, 'other'));
    act(() => type(combobox('Gender')!, ''));
    expect(onChange.mock.calls).toEqual([['other'], ['']]);
  });
});
