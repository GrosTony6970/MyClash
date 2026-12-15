import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { CutLineRow } from './CutLineRow';

/**
 * The cut line had two copies, the admin's Standings tab and the public standings, with the same
 * look (named in part 2's closing review). One row now: its span, its words, its note while the
 * round is not over, and each app's cell padding.
 */
const table = (row: React.ReactElement) =>
  renderToStaticMarkup(
    <table>
      <tbody>{row}</tbody>
    </table>,
  );

describe('CutLineRow', () => {
  it('spans every column, says its words and the note while not final', () => {
    const html = table(
      <CutLineRow span={6} label="Above the line: go on to round 2" note="not final" />,
    );

    expect(html).toContain('colSpan="6"');
    expect(html).toContain('Above the line: go on to round 2');
    expect(html).toContain('<span class="font-normal text-muted"> · not final</span>');
    expect(html).toContain('border-t-2 border-accent px-4');
  });

  it('says no note once final', () => {
    const html = table(<CutLineRow span={3} label="Go on" note={null} />);

    expect(html).not.toContain('text-muted');
  });

  it("takes the public table's tighter cells", () => {
    expect(table(<CutLineRow span={3} label="Go on" note={null} dense />)).toContain(
      'border-t-2 border-accent px-3',
    );
  });
});
