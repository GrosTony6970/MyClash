import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { FormField } from './FormField';

/**
 * Finding G4. A screen-reader user picks a weapon for a team seat and the save is refused: the
 * refusal sentence under the picker was tied to nothing, and nothing announced it. A sighted
 * organiser clicked the label of a wrapped select and the select did not take focus: the label
 * pointed at an id no element carried. `required` never reached the input. The axe gate cannot see
 * any of this, so the attributes are tested here.
 */

/** The value of `name` on the first tag matching `tag` (e.g. `<input`), or null. */
function attr(html: string, tag: string, name: string): string | null {
  const element = html.slice(html.indexOf(tag)).split('>')[0] ?? '';
  const match = element.match(new RegExp(`\\s${name}="([^"]*)"`));
  return match ? (match[1] ?? '') : element.includes(` ${name}=""`) ? '' : null;
}

/** The text inside the element whose id is `id`. */
function textOf(html: string, id: string): string {
  const start = html.indexOf(`id="${id}"`);
  if (start < 0) throw new Error(`no element with id ${id}`);
  return (html.slice(html.indexOf('>', start) + 1).split('<')[0] ?? '').trim();
}

describe('FormField', () => {
  it('ties its label, and its hint, to the input it draws', () => {
    const html = renderToStaticMarkup(<FormField label="Team name" hint="As on the poster" />);
    const id = attr(html, '<input', 'id');
    expect(id).toBeTruthy();
    expect(attr(html, '<label', 'for')).toBe(id);
    expect(textOf(html, attr(html, '<input', 'aria-describedby') ?? '')).toBe('As on the poster');
  });

  it('ties its error to the textarea, marks it invalid, and announces the error', () => {
    const html = renderToStaticMarkup(
      <FormField multiline label="Message" hint="Short" error="Write a message" />,
    );
    expect(attr(html, '<label', 'for')).toBe(attr(html, '<textarea', 'id'));
    expect(attr(html, '<textarea', 'aria-invalid')).toBe('true');
    const errorId = attr(html, '<textarea', 'aria-describedby') ?? '';
    expect(textOf(html, errorId)).toBe('Write a message');
    expect(attr(html, `<p id="${errorId}"`, 'role')).toBe('alert');
    expect(html).not.toContain('Short');
  });

  it('keeps a description the caller gave beside its own', () => {
    const html = renderToStaticMarkup(
      <FormField label="Count" hint="How many" aria-describedby="stock-note" />,
    );
    const ids = (attr(html, '<input', 'aria-describedby') ?? '').split(' ');
    expect(ids).toContain('stock-note');
    expect(ids).toHaveLength(2);
  });

  it('passes required to the input', () => {
    const html = renderToStaticMarkup(<FormField label="Name" required />);
    expect(attr(html, '<input', 'required')).toBe('');
  });

  it('hands its id, description and state to a wrapped control', () => {
    const html = renderToStaticMarkup(
      <FormField label="Seat 1" error="Pick a weapon" required>
        {(control) => (
          <span>
            <select {...control}>
              <option>Longsword</option>
            </select>
          </span>
        )}
      </FormField>,
    );
    const id = attr(html, '<select', 'id');
    expect(id).toBeTruthy();
    expect(attr(html, '<label', 'for')).toBe(id);
    expect(textOf(html, attr(html, '<select', 'aria-describedby') ?? '')).toBe('Pick a weapon');
    expect(attr(html, '<select', 'aria-invalid')).toBe('true');
    expect(attr(html, '<select', 'required')).toBe('');
  });

  it("owns its control's id, which its label points at", () => {
    // @ts-expect-error -- a caller's id would leave the label pointing at nothing.
    const html = renderToStaticMarkup(<FormField label="Name" id="mine" />);
    expect(attr(html, '<label', 'for')).toBe(attr(html, '<input', 'id'));
  });

  it('describes nothing when it has neither hint nor error', () => {
    const html = renderToStaticMarkup(<FormField label="Name" />);
    expect(attr(html, '<input', 'aria-describedby')).toBeNull();
  });
});
