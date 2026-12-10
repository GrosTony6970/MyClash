// @vitest-environment jsdom
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import type { PublicTeamPage } from '@myclash/types/public-team';
// Relative: this app's tsconfig leaves test files out, and Vite applies its `@/` to the files it holds.
import { I18nProvider } from '../../../../../../../src/i18n/I18nProvider';
import TeamPage, { generateMetadata } from './page';
import { TeamPageRefresh } from './TeamPageRefresh';

/**
 * A team's public page (slice 4 plan A6): Lyon in the Team Open. Anna (1) has a public fighter
 * page, Ben (2) has none, number 3 is empty, Chloé is a Reserve and the captain.
 */
const wire = vi.hoisted(() => ({
  event: { kind: 'found', event: { status: 'published', eventKind: 'standard' } } as unknown,
}));

vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));
vi.mock('../../../../../../../src/lib/api-url', () => ({
  getServerApiUrl: () => 'http://api.test',
  getPublicApiUrl: () => 'http://api.test',
}));
vi.mock('../../../../../../../src/lib/login-cookie', () => ({
  requestLoginHeader: async () => ({ cookie: 'sb-access-token=tok' }),
}));
vi.mock('@myclash/next-i18n/server', () => ({
  resolveServerLocale: async () => 'en',
}));
vi.mock('../../../../_lib/event-or-not-found', () => ({
  readEventOnce: async () => wire.event,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ refresh: () => undefined }),
}));
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));
vi.mock('./TeamPageRefresh', () => ({ TeamPageRefresh: () => null }));
// The address Share sends, shown: the real button keeps it for its click.
vi.mock('../../../../../../../src/components/ShareButton', () => ({
  ShareButton: ({ path }: { path: string }) => <button data-path={path}>Share</button>,
}));

const PAGE_PATH = '/api/v1/events/open/tournaments/team-open/teams/lyon';

const bout = (over: Partial<PublicTeamPage['bouts'][number]>): PublicTeamPage['bouts'][number] => ({
  matchId: 'bout-a',
  roundCode: 'TEA-P1-M01',
  opponentName: 'Paris',
  opponentColour: 'amber',
  status: 'completed',
  outcome: 'win',
  ownScore: 5,
  opponentScore: 3,
  ownRoundsWon: null,
  opponentRoundsWon: null,
  ...over,
});

const LYON: PublicTeamPage = {
  tournament: { name: 'Team Open', status: 'running' },
  team: {
    sideId: 'team-lyon',
    name: 'Lyon',
    slug: 'lyon',
    colour: 'teal',
    logoUrl: null,
    size: 3,
    captainName: 'Chloé Martin',
    members: [
      { name: 'Anna Martin', position: 1, captain: false, fighterSlug: 'anna-martin' },
      { name: 'Ben Martin', position: 2, captain: false, fighterSlug: null },
      { name: 'Chloé Martin', position: null, captain: true, fighterSlug: null },
    ],
    outStatus: null,
  },
  bouts: [
    bout({}),
    // Best of three: won 2 rounds to 1, though its last round's board was lost 1-3.
    bout({
      matchId: 'bout-b',
      ownScore: 1,
      opponentScore: 3,
      ownRoundsWon: 2,
      opponentRoundsWon: 1,
    }),
    // Won by forfeit on the lower score: the result is the stored outcome, never the numbers.
    bout({ matchId: 'bout-c', ownScore: 0, opponentScore: 3 }),
    bout({ matchId: 'bout-d', status: 'running', outcome: null, ownScore: 2, opponentScore: 1 }),
    bout({ matchId: 'bout-e', status: 'scheduled', outcome: null, ownScore: 0, opponentScore: 0 }),
    bout({
      matchId: 'bout-f',
      status: 'scheduled',
      outcome: null,
      opponentName: null,
      opponentColour: null,
    }),
  ],
  scorers: {
    rows: [
      {
        name: 'Anna Martin',
        position: 1,
        removed: false,
        fighterSlug: 'anna-martin',
        scored: 6,
        taken: 1,
      },
      { name: 'Ben Martin', position: 2, removed: false, fighterSlug: null, scored: 2, taken: 0 },
      { name: null, position: null, removed: false, fighterSlug: null, scored: 1, taken: 0 },
    ],
    fromCards: 1,
    top: { scored: 6, names: ['Anna Martin'] },
  },
};

function serve(answer: unknown) {
  vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string) =>
    path === PAGE_PATH ? (answer as never) : ({ ok: false, kind: 'http', status: 404 } as never),
  );
}
const ok = (data: PublicTeamPage) => ({ ok: true, data });
const NOT_FOUND = { ok: false, kind: 'http', status: 404 };

const params = {
  params: Promise.resolve({ eventSlug: 'open', tournamentSlug: 'team-open', teamSlug: 'lyon' }),
};

/** The page, drawn as the browser gets it. */
async function draw(): Promise<HTMLElement> {
  const tree = await TeamPage(params as never);
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<I18nProvider locale="en">{tree}</I18nProvider>);
  return host;
}

/** The first element of `type` in a drawn tree, looked for through every element's children. */
function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, type);
      if (found) return found;
    }
    return undefined;
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
  if (node.type === type) return node as ReactElement<Record<string, unknown>>;
  return find(node.props.children, type);
}

const section = (host: HTMLElement, title: string) =>
  [...host.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === title)!;
const texts = (nodes: Iterable<Element>) => [...nodes].map((node) => node.textContent);

beforeEach(() => {
  vi.mocked(apiRequest).mockReset();
  wire.event = { kind: 'found', event: { status: 'published', eventKind: 'standard' } };
});

describe('the team page`s metadata: never listed (ruling 1248)', () => {
  it('a found team: its name as the title, and noindex', async () => {
    serve(ok(LYON));

    const metadata = await generateMetadata(params as never);

    expect(metadata.title).toBe('Lyon');
    expect(metadata.description).toBe(
      createTranslator(getMessages('en'))('publicApp.team.metaDescription', {
        team: 'Lyon',
        tournament: 'Team Open',
      }),
    );
    expect(metadata.robots).toEqual({ index: false });
  });

  it('a team not found: noindex too', async () => {
    serve(NOT_FOUND);

    expect((await generateMetadata(params as never)).robots).toEqual({ index: false });
  });
});

describe('the team page', () => {
  it('reads the team once, with the login (a club member reads a draft`s team)', async () => {
    serve(ok(LYON));

    await TeamPage(params as never);

    expect(vi.mocked(apiRequest)).toHaveBeenCalledWith('http://api.test', PAGE_PATH, {
      cache: 'no-store',
      headers: { cookie: 'sb-access-token=tok' },
    });
  });

  // Ruling 1343: Marc withdrew Lyon. Its page stays, its title marked.
  it('the title of a team out holds the badge; a team still in has none', async () => {
    serve(ok({ ...LYON, team: { ...LYON.team, outStatus: 'withdrawn' } }));
    expect((await draw()).querySelector('h1')?.textContent?.trim()).toBe('Lyon Withdrawn');

    serve(ok(LYON));
    expect((await draw()).querySelector('h1')?.textContent?.trim()).toBe('Lyon');
  });

  it('a 404 is the site`s "not found"', async () => {
    serve(NOT_FOUND);

    await expect(TeamPage(params as never)).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('a failed read is a fault for the error page, never "not found"', async () => {
    serve({ ok: false, kind: 'http', status: 500 });

    await expect(TeamPage(params as never)).rejects.toThrow('The read of the team "lyon" failed');
  });

  it('lists the members: each number, an empty one as "Fighter 3", the Reserve last, the captain', async () => {
    serve(ok(LYON));

    const members = section(await draw(), 'Members');

    expect(texts(members.querySelectorAll('li'))).toEqual([
      '1Anna Martin',
      '2Ben Martin',
      '3Fighter 3',
      'ReserveChloé MartinCaptain',
    ]);
  });

  it('links a member only where her fighter page answers', async () => {
    serve(ok(LYON));

    const members = section(await draw(), 'Members');

    expect(
      [...members.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]),
    ).toEqual([['Anna Martin', '/fighters/anna-martin']]);
  });

  it('lists the bouts with their results, read from the outcome; each opens its bout page, and Back returns here', async () => {
    serve(ok(LYON));

    const bouts = section(await draw(), 'Bouts');
    const results = [...bouts.querySelectorAll('a')].map((a) => [
      a.getAttribute('href'),
      a.lastElementChild?.textContent,
    ]);

    // `boutPageHref`, the one builder, with this page as the way back (closing review 2, M3).
    const back = `?return=${encodeURIComponent('/e/open/t/team-open/team/lyon')}`;
    expect(results).toEqual([
      [`/e/open/match/bout-a${back}`, 'Won 5–3'],
      [`/e/open/match/bout-b${back}`, 'Won 2–1'],
      [`/e/open/match/bout-c${back}`, 'Won 0–3'],
      [`/e/open/match/bout-d${back}`, 'Live 2–1'],
      [`/e/open/match/bout-e${back}`, 'Upcoming'],
      [`/e/open/match/bout-f${back}`, 'Upcoming'],
    ]);
    expect(bouts.textContent).toContain('vs Paris');
    expect(bouts.textContent).toContain('vs opponent to be decided');
  });

  it('draws who scored, the line for the cards and the top scorer', async () => {
    serve(ok(LYON));

    const host = await draw();
    // A section with its heading, as Members and Bouts (closing review 2, M4); the table's
    // caption is for a screen reader only, so the words are not shown twice.
    const table = section(host, 'Who scored').querySelector('table')!;

    expect(table.querySelector('caption')?.textContent).toBe('Who scored');
    expect(table.querySelector('caption')?.className).toBe('sr-only');
    expect(texts(table.querySelectorAll('tbody th'))).toEqual([
      'Anna Martin',
      'Ben Martin',
      'No Fighter recorded',
    ]);
    expect(host.textContent).toContain('From cards: 1');
    expect(host.textContent).toContain('Top scorer: Anna Martin');
  });

  it('a team with no table (no names, or no bout fought) draws none', async () => {
    serve(ok({ ...LYON, scorers: null }));

    expect((await draw()).querySelector('table')).toBeNull();
  });

  it('leads back to its Tournament, by name', async () => {
    serve(ok(LYON));

    const back = (await draw()).querySelector('main > a')!;

    expect([back.textContent, back.getAttribute('href')]).toEqual([
      '←Back to Team Open',
      '/e/open/t/team-open',
    ]);
  });

  it('offers Share where the public can open it, never on a draft Tournament', async () => {
    serve(ok(LYON));
    expect((await draw()).querySelector('main button')).not.toBeNull();
    // Its address from `teamPagePath`, the one builder, which encodes the slugs (closing review 2,
    // M3): a slug the server never makes today shows the encoding.
    serve(ok({ ...LYON, team: { ...LYON.team, slug: 'lyon b' } }));
    expect((await draw()).querySelector('main button')?.getAttribute('data-path')).toBe(
      '/e/open/t/team-open/team/lyon%20b',
    );

    serve(ok({ ...LYON, tournament: { name: 'Team Open', status: 'draft' } }));
    expect((await draw()).querySelector('main button')).toBeNull();
  });

  it('watches the team`s bouts by its id, which it never shows', async () => {
    serve(ok(LYON));

    const tree = await TeamPage(params as never);

    expect(find(tree, TeamPageRefresh)?.props['teamId']).toBe('team-lyon');
    expect((await draw()).innerHTML).not.toContain('team-lyon');
  });
});
