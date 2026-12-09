// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GenderCategory } from '@myclash/types/gender';
// Relative: this app's tsconfig leaves test files out, and Vite applies its `@/` to the files it holds.
import { I18nProvider } from '../../../src/i18n/I18nProvider';
import { GenderField } from './GenderField';

/** Call 53: the Fighter sets her own gender on her profile; a French screen never prints the code word (ruling 1325). */

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});

function mount(
  locale: 'en' | 'fr',
  value: GenderCategory | '',
  onChange: (value: GenderCategory | '') => void = () => undefined,
) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      <I18nProvider locale={locale}>
        <GenderField value={value} onChange={onChange} />
      </I18nProvider>,
    );
  });
  return document.body.querySelector('select')!;
}

/**
 * The name a screen reader speaks, in accname's order (jsdom computes none): `aria-labelledby`
 * first, then a non-blank `aria-label`, then the field's `<label>` elements, whose text holds the
 * hint too.
 */
function accessibleName(select: HTMLSelectElement): string {
  const ids = select.getAttribute('aria-labelledby')?.trim();
  if (ids) {
    return ids
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
      .trim();
  }
  const label = select.getAttribute('aria-label')?.trim();
  if (label) return label;
  return [...(select.labels ?? [])].map((element) => element.textContent ?? '').join(' ');
}

const options = (select: HTMLSelectElement) =>
  [...select.options].map((option) => [option.value, option.textContent]);

function choose(select: HTMLSelectElement, value: string) {
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('GenderField', () => {
  it('offers not said and the three values, in English', () => {
    const select = mount('en', '');
    expect(options(select)).toEqual([
      ['', 'Not said'],
      ['woman', 'Woman'],
      ['man', 'Man'],
      ['other', 'Other'],
    ]);
  });

  it('words them in French and shows the chosen one as « Femme »', () => {
    const select = mount('fr', 'woman');
    expect(options(select)).toEqual([
      ['', 'Non précisé'],
      ['woman', 'Femme'],
      ['man', 'Homme'],
      ['other', 'Autre'],
    ]);
    expect(select.selectedOptions[0]?.textContent).toBe('Femme');
  });

  it('is named by the label word alone and described by its hint', () => {
    const select = mount('en', '');
    expect(accessibleName(select)).toBe('Gender category');
    const hint = document.getElementById(select.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe(
      'Used by an organiser’s team rule, such as "at least one woman on the seats", at an event where your entry is linked to this account and the organiser set no gender on it. The organisers of your events and the MyClash platform team see it; it is hidden on your public profile unless you show it below.',
    );
  });

  it('names who sees it, in French as the privacy text does', () => {
    const select = mount('fr', '');
    expect(accessibleName(select)).toBe('Catégorie de genre');
    const hint = document.getElementById(select.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toContain(
      'Les organisateurs de vos événements et l’équipe de la plateforme MyClash le voient',
    );
  });

  it('hands back the value chosen, and "" for not said', () => {
    const onChange = vi.fn();
    const select = mount('en', 'man', onChange);
    choose(select, 'other');
    expect(onChange).toHaveBeenLastCalledWith('other');
    choose(select, '');
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});
