/**
 * One pick per team in the fighter picker (slice 2b, call 7; T5 review Minor 5): each team's list
 * is a radio group, so a screen reader says "radio, 2 of 4, checked", not "toggle button".
 *
 * web-staff has no React test setup: the list is drawn on the server renderer, with the words
 * stood in (a key).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { pickerEntries, type SideQuestion } from '../lib/fighter-picker';
import { LYON_TEAM } from '../hooks/who-starts.fixtures';
import { SideList } from './WhoStartsDialog';

vi.mock('@myclash/next-i18n/client', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

const LYON: SideQuestion = {
  corner: 'red',
  teamId: 'team-lyon',
  teamName: 'Lyon',
  entries: pickerEntries(LYON_TEAM),
  number: 1,
  chosen: 'seat-2',
  taken: {},
};

const drawn = (chosen: string | null) =>
  renderToStaticMarkup(createElement(SideList, { side: LYON, chosen, onPick: () => undefined }));

describe('a team’s list in the picker', () => {
  it('is one radio group named by the team, one radio per entry', () => {
    const html = drawn('seat-2');

    expect(html.match(/role="radiogroup"/g)).toHaveLength(1);
    const [, labelledBy] = /role="radiogroup" aria-labelledby="([^"]+)"/.exec(html)!;
    expect(html).toMatch(new RegExp(`<p id="${labelledBy}"[^>]*>Lyon</p>`));
    expect(html.match(/role="radio"/g)).toHaveLength(LYON.entries.length);
    expect(html).not.toContain('aria-pressed');
  });

  // T6 review Minor 6: "Who starts?" and "Change fighter" share the list, so a neutral test id.
  it('is found by the picker’s side test id and its corner', () => {
    expect(drawn(null)).toContain('data-testid="fighter-picker-side" data-corner="red"');
  });

  it('checks the pick alone', () => {
    const checked = [...drawn('seat-2').matchAll(/aria-checked="(true|false)"/g)].map((m) => m[1]);

    expect(checked).toEqual(['false', 'true', 'false', 'false']);
    expect(drawn(null)).not.toContain('aria-checked="true"');
  });
});
