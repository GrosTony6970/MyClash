import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/admin';
import { I18nProvider } from '@/i18n/I18nProvider';
import type { AssistantDraft } from '@/components/ai/assistant-draft';
import { DraftPanel } from './DraftPanel';
import { draftOf } from './draft.fixtures';

/**
 * A people draft MyClash closed itself (rulings 1053, 1060): nobody answered it for a day, or somebody
 * in it erased their account. The page says it was closed and what to do, never why, and shows no code.
 */
const noop = () => undefined;
const EN = 'MyClash closed this draft and removed personal data from it. Ask for a new one.';
const FR =
  'MyClash a fermé ce brouillon et en a retiré des données personnelles. Demandez-en un nouveau.';

function shown(locale: 'en' | 'fr', extra: Partial<AssistantDraft>) {
  const html = renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <DraftPanel
        draft={draftOf([], { draftType: 'people_add', ...extra })}
        busy={false}
        isReadOnly={false}
        onApply={noop}
        onReject={noop}
        t={createTranslator(messages[locale])}
      />
    </I18nProvider>,
  );
  return new DOMParser().parseFromString(html, 'text/html').body;
}

describe('a people draft on its page', () => {
  it.each([
    ['en', EN],
    ['fr', FR],
  ] as const)('closed by MyClash says so in %s, and takes no answer', (locale, words) => {
    const page = shown(locale, { status: 'rejected', error: 'people_draft_closed' });

    expect(page.textContent).toContain(words);
    expect(page.textContent).not.toContain('people_draft_closed');
    expect([...page.querySelectorAll('button')].every((button) => button.disabled)).toBe(true);
  });

  it.each([
    ['rejected by somebody', { status: 'rejected', error: null }],
    ['waiting for an answer', { status: 'ready', error: null }],
  ] as const)('%s does not say it', (_, extra) => {
    expect(shown('en', extra).textContent).not.toContain(EN);
  });
});
