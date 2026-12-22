import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Spinner } from './Spinner';

/**
 * Finding G7: the spinner said "Loading…" in English when its caller gave no label, so a French
 * reader heard English (hard rule 6). The label is now the caller's, in the reader's language.
 */
describe('Spinner', () => {
  it('names itself with the label its caller gives', () => {
    const html = renderToStaticMarkup(<Spinner label="Chargement…" />);
    expect(html).toContain('aria-label="Chargement…"');
    expect(html).not.toContain('Loading');
  });

  it('cannot be drawn without a label', () => {
    // @ts-expect-error -- the label is required: there is no English word to fall back on.
    const html = renderToStaticMarkup(<Spinner />);
    expect(html).not.toContain('Loading');
  });
});
