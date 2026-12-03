import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { RulesetMatchFormatBox } from './RulesetMatchFormatBox';

/**
 * A club ruleset's point cap goes up to 100 (rulings 1237, 1285): a relay of 6 Fighters at 10
 * points each needs 60, and the box used to stop at 50.
 */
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

describe("the club ruleset's point cap", () => {
  it('stops at 100', () => {
    act(() =>
      root.render(
        <I18nProvider locale="en">
          <RulesetMatchFormatBox
            own={{}}
            loaded={{}}
            onChange={() => undefined}
            onValidity={() => undefined}
            hasMaxDoubles
            hasVenues
          />
        </I18nProvider>,
      ),
    );
    const label = [...container.querySelectorAll('label')].find((l) =>
      l.textContent?.startsWith('Point cap'),
    );
    if (!label) throw new Error('no field labelled "Point cap"');
    expect(document.getElementById(label.htmlFor)?.getAttribute('max')).toBe('100');
  });
});
