// @vitest-environment jsdom
/**
 * The pad has two addresses: the staff site, and `/staff` on the organiser site (`nav.ts`).
 *
 * Marie opens a bout from the organiser site, then taps "Your pistes". The link said `/lices`, with
 * no mount: the browser left the pad for a page the organiser site does not have.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiceHeader } from '../../app/lices/[liceId]/_components/LiceHeader';
import { padPath } from './nav';

vi.mock('next/link', () => ({
  default: ({ href }: { href: string }) => createElement('a', { href }),
}));
vi.mock('@myclash/next-i18n/client', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('../theme/ThemeSwitcher', () => ({ ThemeSwitcher: () => null }));

const openAt = (path: string) => window.history.replaceState(null, '', path);
afterEach(() => openAt('/'));

describe('padPath', () => {
  it.each([
    ['/lices/l1', '/lices', '/lices'],
    ['/staff/lices/l1', '/lices', '/staff/lices'],
    ['/staff/login', '/lices?arrive=1', '/staff/lices?arrive=1'],
  ])('from %s, %s is %s', (page, path, address) => {
    openAt(page);
    expect(padPath(path)).toBe(address);
  });
});

it('the way back from a bout keeps the mount, when no page is named to return to', () => {
  const header = readFileSync(join(__dirname, '../components/MatchHeader.tsx'), 'utf8');
  expect(header).toContain("backHref ?? padPath(liceId ? `/lices/${liceId}` : '/lices')");
});

describe('the link "Your pistes"', () => {
  it.each([
    ['/lices/l1', '/lices'],
    ['/staff/lices/l1', '/staff/lices'],
  ])('on %s goes to the plain list at %s', (page, list) => {
    openAt(page);
    const header = createElement(LiceHeader, { liceName: 'Piste 1' });
    expect(renderToStaticMarkup(header)).toContain(`href="${list}"`);
  });
});

/** web-staff's screens, tests out. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

it('no screen goes to a page of the pad without its mount', () => {
  const app = join(__dirname, '../..');
  // The argument of a navigation, or a link's address: its own pages, never a picture's file.
  const goes = /(?:router\.(?:push|replace)\(|\bhref=\{?|location\.href = )([^\n]*)/g;
  const page =
    /["'`]\/(?:lices|matches|login|desk|gear|photos)\b|(?:PathForRole|WithNoNetwork)\(|landingPath/;
  const bare = [...sources(join(app, 'app')), ...sources(join(app, 'src'))].flatMap((path) =>
    [...readFileSync(path, 'utf8').matchAll(goes)]
      .filter(([, to]) => page.test(to!) && !/padPath\(|\$\{staffRoutePrefix\(/.test(to!))
      .map(([line]) => `${relative(app, path).replaceAll('\\', '/')}: ${line}`),
  );
  expect(bare).toEqual([]);
});
