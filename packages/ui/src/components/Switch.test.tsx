import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Switch } from './Switch';

/**
 * Finding G6. A Fighter on a phone in a bright hall opens Privacy settings: an "off" switch was a
 * pale grey pill (`border` #e7e5e4) on a white card, 1.26 to 1 where a control needs 3 to 1, and 20
 * px tall where a target needs 24. The focus ring showed on a mouse click too. The axe gate cannot
 * see a control's edge, so the classes are tested here.
 */
const classesOf = (checked: boolean): string[] => {
  const html = renderToStaticMarkup(<Switch checked={checked} onChange={() => undefined} />);
  return (html.match(/<button[^>]*class="([^"]*)"/)?.[1] ?? '').split(' ');
};

describe('Switch', () => {
  it('draws an "off" switch with an edge in the muted ink (4.76 to 1 on the light card today)', () => {
    expect(classesOf(false)).toContain('border-muted');
    expect(classesOf(false)).not.toContain('border-transparent');
  });

  it('keeps the "on" switch one solid accent', () => {
    expect(classesOf(true)).toEqual(expect.arrayContaining(['bg-accent', 'border-accent']));
  });

  it('is 24 px tall, the smallest target a finger is promised', () => {
    expect(classesOf(false)).toContain('h-6');
  });

  it('shows its focus ring to the keyboard only', () => {
    const classes = classesOf(false);
    expect(classes).toContain('focus-visible:ring-2');
    expect(classes.filter((c) => c.startsWith('focus:'))).toEqual([]);
  });
});
