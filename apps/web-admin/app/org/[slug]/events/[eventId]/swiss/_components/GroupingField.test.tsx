import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import type { SwissGrouping } from '../useSwissAdmin';
import { GroupingField } from './GroupingField';

let root: Root;
let host: HTMLDivElement;
let saved: SwissGrouping;

function Form() {
  const [grouping, setGrouping] = useState<SwissGrouping>({
    kind: 'scoreBands',
    boundaries: [0.5],
  });
  return (
    <GroupingField
      grouping={grouping}
      players={[]}
      disabled={false}
      disabledReason={null}
      onChange={(next) => {
        saved = next;
        setGrouping(next);
      }}
    />
  );
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root.render(
      <I18nProvider locale="en">
        <Form />
      </I18nProvider>,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const box = () => host.querySelector<HTMLInputElement>('input:not([type="radio"])')!;

function setBox(value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), value);
    box().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** One key at a time, each on what the box shows, as a person types. */
const type = (text: string) => [...text].forEach((key) => setBox(box().value + key));

describe('the boundaries of the Swiss score bands', () => {
  it('can be typed key by key', () => {
    setBox('');
    expect(box().value).toBe('');
    expect(saved).toEqual({ kind: 'scoreBands', boundaries: [] });

    type('0.25, 0.5');
    expect(box().value).toBe('0.25, 0.5');
    expect(saved).toEqual({ kind: 'scoreBands', boundaries: [0.25, 0.5] });
  });

  it('shows the numbers that count once the box is left', () => {
    setBox('0.2, , x, 0.40');
    expect(saved).toEqual({ kind: 'scoreBands', boundaries: [0.2, 0.4] });
    act(() => void box().dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    expect(box().value).toBe('0.2, 0.4');
  });
});
