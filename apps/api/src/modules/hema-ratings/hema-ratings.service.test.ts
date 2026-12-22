import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HemaRatingsService, parseHemaRatingsDetailHtml } from './hema-ratings.service';
import { Logger } from '@nestjs/common';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  supabaseChain,
} from '../../common/testing/supabase-chain';

function makeLatestSnapshotChain(result: unknown) {
  const chain = {
    select: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(result),
  };
  chain.select.mockReturnValue(chain);
  chain.order.mockReturnValue(chain);
  chain.limit.mockReturnValue(chain);
  return chain;
}

/** A rating asks two tables: the catalogue answers its own rows, never the snapshot. */
const besideWeapons = (snapshotChain: unknown) =>
  vi.fn((table: string) =>
    table === 'weapon_catalog'
      ? supabaseChain({
          data: [{ name: 'Longsword', hema_ratings_names: ['Longsword'] }],
          error: null,
        })
      : snapshotChain,
  );

/**
 * Chain that supports BOTH read (`.select().order().limit().maybeSingle()`)
 * and write (`.update(...).eq(...)`) paths against the same table mock,
 * needed by tests that exercise patchSnapshotEntry via the search /
 * sync surfaces.
 */
function makeReadWriteSnapshotChain(readResult: unknown) {
  const chain = {
    select: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(readResult),
    update: vi.fn(),
    eq: vi.fn().mockResolvedValue({ data: null, error: null }),
  };
  chain.select.mockReturnValue(chain);
  chain.order.mockReturnValue(chain);
  chain.limit.mockReturnValue(chain);
  chain.update.mockReturnValue(chain);
  return chain;
}

beforeEach(() => {
  // Tests opt into mocking fetch when they exercise the upstream HEMA
  // path. Default to rejecting so an unmocked test doesn't accidentally
  // hit hemaratings.com over the network — slow, flaky, and a violation
  // of unit-test isolation.
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fetch disabled in unit tests')));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('HemaRatingsService', () => {
  it('parses current HEMA detail table layout with club, nationality, and all weighted ratings', () => {
    const parsed = parseHemaRatingsDetailHtml(
      '990002',
      `
      <h1>Camille Roussel</h1>
      <article>
        <table>
          <tbody>
            <tr><td><strong>Club</strong></td><td><a href="/clubs/details/1078/">Lyon AMHE</a></td></tr>
            <tr><td><strong>Nationality</strong></td><td>France <i class="flag-icon flag-icon-fr" title="France"></i></td></tr>
          </tbody>
        </table>
      </article>
      <article>
        <h3>Ratings</h3>
        <table class="table table-striped">
          <thead>
            <tr>
              <th>Category</th>
              <th>Last competed</th>
              <th>Rank (current)</th>
              <th>Weighted Rating (current)</th>
              <th>Rank (best)</th>
              <th>Weighted Rating (best)</th>
            </tr>
          </thead>
          <tbody>
            <tr><td colspan="6"><strong>Longsword</strong></td></tr>
            <tr>
              <td>- <a href="/periods/details/?ratingsetid=1">Mixed &amp; Men&#39;s Steel Longsword</a></td>
              <td>October 2025</td>
              <td>523 (top 7%)</td>
              <td>1532.6</td>
              <td>456 (February 2022)</td>
              <td>1543.3 (October 2025)</td>
            </tr>
            <tr><td colspan="6"><strong>Sabre</strong></td></tr>
            <tr>
              <td>- <a>Mixed &amp; Men&#39;s Steel Sabre</a></td>
              <td>November 2024</td>
              <td>896 (top 28%)</td>
              <td>1286.9</td>
              <td>193 (March 2022)</td>
              <td>1306.5 (November 2024)</td>
            </tr>
            <tr><td colspan="6"><strong>Rapier and Dagger</strong></td></tr>
            <tr>
              <td>- <a>Mixed &amp; Men&#39;s Steel Rapier and Dagger</a></td>
              <td>October 2025</td>
              <td>192 (top 13%)</td>
              <td>1460.9</td>
              <td>153 (October 2025)</td>
              <td>1465.9 (October 2025)</td>
            </tr>
            <tr><td colspan="6"><strong>Single Rapier</strong></td></tr>
            <tr>
              <td>- <a>Mixed &amp; Men&#39;s Steel Single Rapier</a></td>
              <td>May 2025</td>
              <td>173 (top 8% of island)</td>
              <td>1542.2</td>
              <td>136 (May 2025)</td>
              <td>1553 (May 2025)</td>
            </tr>
            <tr><td colspan="6"><strong>Sword and Buckler</strong></td></tr>
            <tr>
              <td>- <a>Mixed &amp; Men&#39;s Steel Sword and Buckler</a></td>
              <td>November 2019</td>
              <td>Inactive</td>
              <td>1268.3</td>
              <td>72 (September 2018)</td>
              <td>1492.1 (September 2018)</td>
            </tr>
            <tr><td colspan="6"><strong>Sidesword</strong></td></tr>
            <tr>
              <td>- <a>Mixed &amp; Men&#39;s Steel Single Sidesword</a></td>
              <td>May 2025</td>
              <td>100 (top 11%)</td>
              <td>1482.9</td>
              <td>75 (May 2025)</td>
              <td>1495.1 (May 2025)</td>
            </tr>
          </tbody>
        </table>
      </article>
      `,
    );

    expect(parsed.club).toBe('Lyon AMHE');
    expect(parsed.nationality).toBe('France');
    expect(parsed.ratings).toHaveLength(6);
    expect(parsed.ratings[0]).toEqual({
      weapon: 'Longsword',
      category: "Mixed & Men's Steel Longsword",
      rank: 523,
      weightedRating: 1532.6,
      lastCompeted: '2025-10-01',
    });
    expect(parsed.ratings.map((rating) => rating.weapon)).toEqual([
      'Longsword',
      'Sabre',
      'Rapier and Dagger',
      'Single Rapier',
      'Sword and Buckler',
      'Sidesword',
    ]);
  });

  it('parses HEMA detail HTML rating rows with weighted rating and last competed month', () => {
    const parsed = parseHemaRatingsDetailHtml(
      '990001',
      `
      <h2>Oscar Lindqvist</h2>
      <p>Club <a>Smart HEMA Clubs</a></p>
      <p>Nationality United Kingdom</p>
      <h3>Ratings</h3>
      <p>Category Rank (current) Weighted Rating (current) Rank (best) Weighted Rating (best)</p>
      <h4>Longsword</h4>
      <p>- <a>Mixed &amp; Men's Steel Longsword</a> 364 (top 5%) 1583.2 303 (November 2025) 1604.3 (November 2025)</p>
      <h4>Sword and Buckler</h4>
      <p>- <a>Mixed Steel Sword and Buckler</a> 163 (top 10%) 1512.4 163 (March 2026) 1520.3 (November 2025)</p>
      <h3>Full rating histories</h3>
      <h4>Mixed &amp; Men's Steel Longsword</h4>
      <p>February 2026</p><p>354</p><p>1585.8</p>
      <p>March 2026</p><p>364</p><p>1583.2</p>
      <h4>Mixed Steel Sword and Buckler</h4>
      <p>January 2026</p><p>163</p><p>1512.4</p>
      `,
    );

    expect(parsed).toEqual({
      id: '990001',
      name: 'Oscar Lindqvist',
      club: 'Smart HEMA Clubs',
      nationality: 'United Kingdom',
      detailsUrl: 'https://hemaratings.com/fighters/details/990001/',
      ratings: [
        {
          weapon: 'Longsword',
          category: "Mixed & Men's Steel Longsword",
          rank: 364,
          weightedRating: 1583.2,
          lastCompeted: '2026-03-01',
        },
        {
          weapon: 'Sword and Buckler',
          category: 'Mixed Steel Sword and Buckler',
          rank: 163,
          weightedRating: 1512.4,
          lastCompeted: '2026-01-01',
        },
      ],
    });
  });

  it('returns top 5 matches from latest snapshot', async () => {
    const fighters = [
      { id: 101, name: 'Jean Dupont', club: 'Lyon AMHE' },
      { id: 102, name: 'Jean Martin', club: 'Cercle PRMD' },
      { id: 103, name: 'Marie Dupont', club: 'Lyon AMHE' },
      { id: 104, name: 'John Dupond', club: 'London HEMA' },
      { id: 105, name: 'Jeanne Dupoix', club: 'Paris HEMA' },
      { id: 106, name: 'Jean Other', club: 'Other Club' },
      { id: 107, name: 'Unrelated Person', club: 'Other Club' },
    ];
    const from = vi
      .fn()
      .mockReturnValue(makeLatestSnapshotChain({ data: { fighters }, error: null }));
    const service = new HemaRatingsService({ service: { from } } as never);

    const results = await service.search('jean dupont', 5);

    expect(results).toHaveLength(5);
    expect(results[0]).toEqual({
      id: '101',
      name: 'Jean Dupont',
      club: 'Lyon AMHE',
      // Snapshot entries here have no nationality and fetch is stubbed to
      // fail in tests — degrades silently to null per design.
      nationality: null,
      detailsUrl: 'https://hemaratings.com/fighters/details/101/',
    });
    expect(results.map((r) => r.id)).not.toContain('107');
  });

  it('strips truncated-anchor residue from club (parser-mangled shape)', async () => {
    // Reproduces the tournament-organizer report: the picker's club
    // column showed the raw text `href="/fighters/details/5716/"> De
    // Feu et d'Acier <a` instead of `De Feu et d'Acier`. The sync
    // worker's parseHtml mangled the upstream anchor so the stored
    // value has a leading `attr="value">` fragment AND a trailing
    // orphan `<a` (no closing `>`) — neither shape contains a
    // well-formed <…> pair, so the original cleanHtmlText regex
    // (/<[^>]+>/g) matched nothing and let the garbage through.
    const fighters = [
      {
        id: 5716,
        name: 'Some Fighter',
        club: 'href="/fighters/details/5716/"> De Feu et d\'Acier <a',
        nationality: 'France',
      },
    ];
    const from = vi
      .fn()
      .mockReturnValue(makeLatestSnapshotChain({ data: { fighters }, error: null }));
    const service = new HemaRatingsService({ service: { from } } as never);

    const results = await service.search('some', 5);

    expect(results).toHaveLength(1);
    expect(results[0]?.club).toBe("De Feu et d'Acier");
  });

  it('strips a leading attribute fragment with no trailing orphan tag', async () => {
    // Shape: `attr="value">Visible` — only the leading parse-residue
    // survived. Verifies the new leading-fragment regex doesn't need
    // the trailing-orphan pass to fire.
    const fighters = [
      {
        id: 5717,
        name: 'Other Fighter',
        club: 'href="/clubs/details/42/">Bristol HEMA',
        nationality: 'United Kingdom',
      },
    ];
    const from = vi
      .fn()
      .mockReturnValue(makeLatestSnapshotChain({ data: { fighters }, error: null }));
    const service = new HemaRatingsService({ service: { from } } as never);

    const results = await service.search('other', 5);

    expect(results[0]?.club).toBe('Bristol HEMA');
  });

  it('strips a trailing orphan opening tag with no leading fragment', async () => {
    // Shape: `Visible <tag` — only the trailing orphan survived (the
    // upstream lost the closing `>`).
    const fighters = [
      {
        id: 5718,
        name: 'Third Fighter',
        club: 'Paris HEMA <a',
        nationality: 'France',
      },
    ];
    const from = vi
      .fn()
      .mockReturnValue(makeLatestSnapshotChain({ data: { fighters }, error: null }));
    const service = new HemaRatingsService({ service: { from } } as never);

    const results = await service.search('third', 5);

    expect(results[0]?.club).toBe('Paris HEMA');
  });

  it('preserves legitimate text containing > or < without HTML markup', async () => {
    // Guard rail: the new regex passes are GATED so they only strip
    // shapes that look like HTML attributes / tags. A legitimate
    // `Bigger > Smaller` value (no `attr="value">` prefix) and
    // `I <3 fencing` (no alphabetic char after `<`) must survive.
    const fighters = [
      {
        id: 5719,
        name: 'I <3 fencing',
        club: 'Bigger > Smaller Club',
        nationality: null,
      },
    ];
    const from = vi
      .fn()
      .mockReturnValue(makeLatestSnapshotChain({ data: { fighters }, error: null }));
    const service = new HemaRatingsService({ service: { from } } as never);

    const results = await service.search('fencing', 5);

    expect(results[0]?.name).toBe('I <3 fencing');
    expect(results[0]?.club).toBe('Bigger > Smaller Club');
  });

  it('strips HTML residue from name and club before returning', async () => {
    // The sync worker's parseHtml (workers/hema-ratings-sync.worker.ts) strips
    // tags BEFORE decoding entities, so escaped anchors in the upstream
    // listing come back as live <a> tags in the stored club field. Search()
    // is the read boundary that must defend every consumer, so name and
    // club go through cleanHtmlText on the way out.
    const fighters = [
      {
        id: 990002,
        name: 'Jean &amp; Dupont',
        club: '<a href="/fighters/details/990002/">Lyon AMHE</a>',
        nationality: 'France',
      },
    ];
    const from = vi
      .fn()
      .mockReturnValue(makeLatestSnapshotChain({ data: { fighters }, error: null }));
    const service = new HemaRatingsService({ service: { from } } as never);

    const results = await service.search('lyon', 5);

    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({
      id: '990002',
      name: 'Jean & Dupont',
      club: 'Lyon AMHE',
      nationality: 'France',
      detailsUrl: 'https://hemaratings.com/fighters/details/990002/',
    });
  });

  it('returns cached nationality from the snapshot without calling fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const fighters = [
      { id: 990001, name: 'Oscar Lindqvist', club: 'Smart HEMA Clubs', nationality: 'Ireland' },
    ];
    const from = vi
      .fn()
      .mockReturnValue(makeLatestSnapshotChain({ data: { fighters }, error: null }));
    const service = new HemaRatingsService({ service: { from } } as never);

    const results = await service.search('Lindqvist', 5);

    expect(results).toEqual([
      {
        id: '990001',
        name: 'Oscar Lindqvist',
        club: 'Smart HEMA Clubs',
        nationality: 'Ireland',
        detailsUrl: 'https://hemaratings.com/fighters/details/990001/',
      },
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('syncByHemaRatingsId fetches the profile and patches the snapshot', async () => {
    const html = `
      <h1>Camille Roussel</h1>
      <table>
        <tbody>
          <tr><td>Club</td><td>Lyon AMHE</td></tr>
          <tr><td>Nationality</td><td>France</td></tr>
        </tbody>
      </table>
      <h3>Ratings</h3>
      <table>
        <tbody>
          <tr><td><strong>Longsword</strong></td></tr>
          <tr><td>- Mixed Steel Longsword</td><td>October 2025</td><td>500</td><td>1500</td><td>400</td><td>1550</td></tr>
        </tbody>
      </table>
    `;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(html)),
    );
    const chain = makeReadWriteSnapshotChain({
      data: { id: 'snap-1', fighters: [{ id: 990002, name: 'Old' }] },
      error: null,
    });
    const from = vi.fn().mockReturnValue(chain);
    const service = new HemaRatingsService({ service: { from } } as never);

    await service.syncByHemaRatingsId('990002');

    expect(chain.update).toHaveBeenCalledTimes(1);
    const [updatePayload] = chain.update.mock.calls[0] as [{ fighters: unknown[] }];
    expect(updatePayload.fighters).toEqual([
      expect.objectContaining({ id: 990002, name: 'Camille Roussel', nationality: 'France' }),
    ]);
  });

  it('syncByHemaRatingsId swallows upstream failures (fire-and-forget contract)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNRESET')));
    const from = vi.fn().mockReturnValue(makeLatestSnapshotChain({ data: null, error: null }));
    const service = new HemaRatingsService({ service: { from } } as never);

    await expect(service.syncByHemaRatingsId('990002')).resolves.toBeUndefined();
  });

  it('returns empty list when no snapshot exists', async () => {
    const from = vi.fn().mockReturnValue(makeLatestSnapshotChain({ data: null, error: null }));
    const service = new HemaRatingsService({ service: { from } } as never);

    await expect(service.search('jean', 5)).resolves.toEqual([]);
  });

  it('returns enriched HEMA profile by id from latest snapshot', async () => {
    const fighters = [
      {
        id: 990001,
        name: 'Oscar Lindqvist',
        club: 'Smart HEMA Clubs',
        detailsUrl: 'https://hemaratings.com/fighters/details/990001/',
        ratings: [
          {
            weapon: 'Longsword',
            category: "Mixed & Men's Steel Longsword",
            rank: 364,
            weightedRating: 1583.2,
            lastCompeted: '2026-03-01',
          },
        ],
      },
    ];
    const from = besideWeapons(
      makeLatestSnapshotChain({
        data: { synced_at: '2026-05-02T00:00:00.000Z', fighters },
        error: null,
      }),
    );
    const service = new HemaRatingsService({ service: { from } } as never);

    await expect(service.getProfile('990001')).resolves.toEqual({
      byWeapon: [{ weapon: 'Longsword', rating: fighters[0]!.ratings[0] }],
      id: '990001',
      name: 'Oscar Lindqvist',
      club: 'Smart HEMA Clubs',
      nationality: null,
      detailsUrl: 'https://hemaratings.com/fighters/details/990001/',
      syncedAt: '2026-05-02T00:00:00.000Z',
      ratings: [
        {
          weapon: 'Longsword',
          category: "Mixed & Men's Steel Longsword",
          rank: 364,
          weightedRating: 1583.2,
          lastCompeted: '2026-03-01',
        },
      ],
    });
  });

  // A profile only shows ratings: a catalogue that cannot be read must not take the page down.
  it('gives the profile under the HEMA Ratings names when the catalogue cannot be read', async () => {
    quietFailedCalls();
    const rating = {
      weapon: 'Single Rapier',
      category: 'Mixed Steel Single Rapier',
      rank: 5,
      weightedRating: 1500,
      lastCompeted: '2026-03-01',
    };
    const db = mockSupabase({
      hema_ratings_snapshots: {
        rows: [
          {
            synced_at: '2026-05-02T00:00:00.000Z',
            fighters: [{ id: 990001, name: 'Oscar Lindqvist', ratings: [rating] }],
          },
        ],
      },
      weapon_catalog: { data: null, error: { message: 'secret db text', code: '57014' } },
    });
    const service = new HemaRatingsService(db as never);

    const profile = await service.getProfile('990001');

    expect(profile.byWeapon).toEqual([{ weapon: 'Single Rapier', rating }]);
  });

  it('resolves same-weapon weighted ratings and ignores stale rows', async () => {
    const fighters = [
      {
        id: 1,
        ratings: [
          {
            weapon: 'Longsword',
            category: 'Open',
            rank: 10,
            weightedRating: 1500,
            lastCompeted: '2026-01-01',
          },
          {
            weapon: 'Sabre',
            category: 'Open',
            rank: 1,
            weightedRating: 1900,
            lastCompeted: '2026-01-01',
          },
        ],
      },
      {
        id: 2,
        ratings: [
          {
            weapon: 'Longsword',
            category: 'Open',
            rank: 20,
            weightedRating: 1600,
            lastCompeted: '2022-01-01',
          },
        ],
      },
    ];
    const from = besideWeapons(makeLatestSnapshotChain({ data: { fighters }, error: null }));
    const service = new HemaRatingsService({ service: { from } } as never);

    const resolved = await service.resolveWeightedRatings(['1', '2'], 'long sword', {
      now: new Date('2026-05-02T00:00:00.000Z'),
    });

    expect(resolved.get('1')).toBe(1500);
    expect(resolved.has('2')).toBe(false);
  });

  // HEMA Ratings heads the ratings of "Sword & Buckler" with "Sword and Buckler".
  describe('a weapon HEMA Ratings writes another way', () => {
    const now = new Date('2026-05-02T00:00:00.000Z');
    const buckler = () => {
      const db = mockSupabase({
        hema_ratings_snapshots: {
          rows: [
            {
              synced_at: '2026-05-01T00:00:00.000Z',
              fighters: [
                {
                  id: 990001,
                  name: 'Invented Fencer',
                  ratings: [
                    {
                      weapon: 'Sword and Buckler',
                      category: 'Mixed Steel Sword and Buckler',
                      rank: 163,
                      weightedRating: 1500,
                      lastCompeted: '2026-01-01',
                    },
                  ],
                },
              ],
            },
          ],
        },
        weapon_catalog: {
          rows: [
            { name: 'Longsword', hema_ratings_names: ['Longsword'] },
            { name: 'Sword & Buckler', hema_ratings_names: ['Sword and Buckler'] },
          ],
        },
      });
      return { db, service: new HemaRatingsService(db as never) };
    };

    it('rates a Fighter by the linked name, for one read of the catalogue', async () => {
      const { db, service } = buckler();

      await expect(
        service.resolveWeightedRatings(['990001'], 'Sword & Buckler', { now }),
      ).resolves.toEqual(new Map([['990001', 1500]]));
      expect(selectsFor(db.from, 'weapon_catalog')).toEqual(['name, hema_ratings_names']);
    });

    it('rates by number and by name alike, for one read of each table whatever the weapons', async () => {
      const { db, service } = buckler();
      const rating = { weightedRating: 1500, rank: 163 };

      await expect(
        service.resolveWeaponRatings(
          ['990001'],
          ['Invented Fencer'],
          ['Sword & Buckler', 'Longsword'],
          { now },
        ),
      ).resolves.toEqual(
        new Map([
          [
            'Sword & Buckler',
            {
              byId: new Map([['990001', rating]]),
              byName: new Map([['fencer invented', rating]]),
            },
          ],
          ['Longsword', { byId: new Map(), byName: new Map() }],
        ]),
      );
      // The snapshot holds everybody on HEMA Ratings: read once, not once per weapon.
      expect(queriedTables(db.from)).toEqual(['hema_ratings_snapshots', 'weapon_catalog']);
    });
  });

  // G1 (ruling 1145): a failed snapshot read is a fault, never "nobody is rated".
  describe('a failed ratings snapshot read', () => {
    beforeEach(quietFailedCalls);
    const failed = (code: string | undefined) =>
      makeLatestSnapshotChain({ data: null, error: { message: 'secret db text', code } });

    it.each([['57014'], [undefined]])(
      'resolveWeightedRatings throws a fault in words (code %s), with the whole select',
      async (code) => {
        const chain = failed(code);
        const from = vi.fn().mockReturnValue(chain);
        const service = new HemaRatingsService({ service: { from } } as never);

        const error = await service
          .resolveWeightedRatings(['1'], 'longsword')
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(OwnWordsError);
        expect((error as Error).message).not.toContain('secret');
        expect(from).toHaveBeenCalledWith('hema_ratings_snapshots');
        expect(chain.select.mock.calls).toEqual([['fighters, synced_at']]);
        expect(chain.order.mock.calls).toEqual([['synced_at', { ascending: false }]]);
        expect(chain.limit.mock.calls).toEqual([[1]]);
      },
    );

    it('getProfile throws the fault, not a 404 for a profile that may exist', async () => {
      const from = vi.fn().mockReturnValue(failed('57014'));
      const service = new HemaRatingsService({ service: { from } } as never);

      const error = await service.getProfile('990001').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(OwnWordsError);
      expect((error as Error).message).toBe(
        'the read of hema_ratings_snapshots: query_canceled (57014)',
      );
    });

    it('bestEffort answers unrated and logs the code in words, never the text', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn');
      const from = besideWeapons(failed('57014'));
      const service = new HemaRatingsService({ service: { from } } as never);

      await expect(
        service.resolveWeightedRatings(['1'], 'longsword', { bestEffort: true }),
      ).resolves.toEqual(new Map());
      await expect(
        service.resolveWeaponRatings(['1'], ['Jean'], ['longsword'], { bestEffort: true }),
      ).resolves.toEqual(new Map([['longsword', { byId: new Map(), byName: new Map() }]]));

      const said = warn.mock.calls.map((call) => String(call[0]));
      expect(said).toEqual(
        Array(2).fill(
          'ratings shown unrated, the snapshot could not be read: the read of hema_ratings_snapshots: query_canceled (57014)',
        ),
      );
    });

    it('resolveWeaponRatings throws too', async () => {
      const from = vi.fn().mockReturnValue(failed('57014'));
      const service = new HemaRatingsService({ service: { from } } as never);

      await expect(service.resolveWeaponRatings(['1'], ['Jean'], ['longsword'])).rejects.toThrow(
        'the read of hema_ratings_snapshots: query_canceled (57014)',
      );
    });

    it('no snapshot row yet is still "nobody is rated", and no weapon reads nothing', async () => {
      const from = besideWeapons(makeLatestSnapshotChain({ data: null, error: null }));
      const service = new HemaRatingsService({ service: { from } } as never);

      await expect(service.resolveWeightedRatings(['1'], null)).resolves.toEqual(new Map());
      await expect(service.resolveWeaponRatings(['1'], ['Jean'], [])).resolves.toEqual(new Map());
      expect(from).not.toHaveBeenCalled();
      await expect(service.resolveWeightedRatings(['1'], 'longsword')).resolves.toEqual(new Map());
      expect(queriedTables(from as never)).toEqual(['hema_ratings_snapshots', 'weapon_catalog']);
    });
  });

  // ── Admin surface ────────────────────────────────────────────────────────

  describe('admin surface', () => {
    function makeFromMock(tableHandlers: Record<string, () => unknown>) {
      return vi.fn((table: string) => {
        const handler = tableHandlers[table];
        if (!handler) throw new Error(`Unexpected supabase.from('${table}') in test`);
        return handler();
      });
    }

    it('listTrackedFighters joins global_persons with the latest snapshot ratings', async () => {
      const personsRows = [
        {
          id: 'gp-1',
          slug: 'jean-dupont',
          display_name: 'Jean Dupont',
          given_name: 'Jean',
          family_name: 'Dupont',
          hema_ratings_id: '990002',
          photo_url: null,
          club_id: 'club-1',
          clubs: { name: 'Lyon AMHE' },
        },
      ];
      const snapshot = {
        synced_at: '2026-05-25T00:00:00.000Z',
        fighters: [
          {
            id: 990002,
            name: 'Jean Dupont',
            club: 'Lyon AMHE',
            nationality: 'France',
            ratings: [
              {
                weapon: 'Longsword',
                category: 'Mixed',
                rank: 523,
                weightedRating: 1532.6,
                lastCompeted: '2025-10-01',
              },
              {
                weapon: 'Sabre',
                category: 'Mixed',
                rank: 896,
                weightedRating: 1286.9,
                lastCompeted: '2024-11-01',
              },
            ],
          },
        ],
      };

      const personsChain = {
        select: vi.fn().mockReturnThis(),
        not: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({ data: personsRows, error: null }),
      };
      const from = makeFromMock({
        global_persons: () => personsChain,
        hema_ratings_snapshots: () => makeLatestSnapshotChain({ data: snapshot, error: null }),
      });
      const service = new HemaRatingsService({ service: { from } } as never);

      const result = await service.listTrackedFighters();
      expect(result).toHaveLength(1);
      expect(result[0]!.globalPersonId).toBe('gp-1');
      expect(result[0]!.hemaRatingsId).toBe('990002');
      expect(result[0]!.clubName).toBe('Lyon AMHE');
      expect(result[0]!.ratings).toHaveLength(2);
      expect(result[0]!.lastCompeted).toBe('2025-10-01');
      expect(result[0]!.profileMissing).toBe(false);
      expect(result[0]!.syncedAt).toBe('2026-05-25T00:00:00.000Z');
    });

    it('listTrackedFighters flags profileMissing when no snapshot row matches the hema_ratings_id', async () => {
      const personsChain = {
        select: vi.fn().mockReturnThis(),
        not: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({
          data: [
            {
              id: 'gp-2',
              slug: null,
              display_name: 'Marie Curie',
              given_name: 'Marie',
              family_name: 'Curie',
              hema_ratings_id: '99999',
              photo_url: null,
              club_id: null,
              clubs: null,
            },
          ],
          error: null,
        }),
      };
      const from = makeFromMock({
        global_persons: () => personsChain,
        hema_ratings_snapshots: () =>
          makeLatestSnapshotChain({
            data: { synced_at: '2026-05-25T00:00:00.000Z', fighters: [] },
            error: null,
          }),
      });
      const service = new HemaRatingsService({ service: { from } } as never);

      const result = await service.listTrackedFighters();
      expect(result[0]!.profileMissing).toBe(true);
      expect(result[0]!.ratings).toEqual([]);
      expect(result[0]!.lastCompeted).toBeNull();
    });

    it('listTrackedFighters returns an empty array when no global_persons are tracked', async () => {
      const personsChain = {
        select: vi.fn().mockReturnThis(),
        not: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({ data: [], error: null }),
      };
      const from = makeFromMock({ global_persons: () => personsChain });
      const service = new HemaRatingsService({ service: { from } } as never);

      await expect(service.listTrackedFighters()).resolves.toEqual([]);
    });

    // A merged-away profile keeps its number (0299): the page listed the number twice.
    it('listTrackedFighters lists live profiles only', async () => {
      const row = (id: string, over = {}) => ({
        id,
        hema_ratings_id: '990002',
        clubs: null,
        ...over,
      });
      const db = mockSupabase({
        global_persons: {
          rows: [
            row('merged', { merged_into_id: 'live' }),
            row('deleted', { deleted_at: '2026-01-01T00:00:00Z' }),
            row('erased', { account_deleted_at: '2026-01-01T00:00:00Z' }),
            row('live'),
          ],
        },
        hema_ratings_snapshots: { data: null, error: null },
      });
      const listed = await new HemaRatingsService(db as never).listTrackedFighters();
      expect(listed.map((fighter) => fighter.globalPersonId)).toEqual(['live']);
      expect(filtersFor(db.from, 'global_persons', 'is')).toEqual([
        ['deleted_at', null],
        ['merged_into_id', null],
        ['account_deleted_at', null],
      ]);
      expect(selectsFor(db.from, 'global_persons')).toEqual([
        'id, slug, display_name, given_name, family_name, hema_ratings_id, photo_url, club_id, clubs(name)',
      ]);
    });

    it('getSyncHistory returns rows ordered newest first', async () => {
      const rows = [
        { id: 'snap-2', synced_at: '2026-05-25T03:30:00.000Z', fighter_count: 31_204 },
        { id: 'snap-1', synced_at: '2026-05-24T03:30:00.000Z', fighter_count: 31_198 },
      ];
      const historyChain = {
        select: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data: rows, error: null }),
      };
      const from = makeFromMock({ hema_ratings_snapshots: () => historyChain });
      const service = new HemaRatingsService({ service: { from } } as never);

      const result = await service.getSyncHistory(5);
      expect(historyChain.limit).toHaveBeenCalledWith(5);
      expect(result).toEqual([
        { id: 'snap-2', syncedAt: '2026-05-25T03:30:00.000Z', fighterCount: 31_204 },
        { id: 'snap-1', syncedAt: '2026-05-24T03:30:00.000Z', fighterCount: 31_198 },
      ]);
    });

    it('enqueueSync adds a job onto the BullMQ queue', async () => {
      const queue = { add: vi.fn().mockResolvedValue({ id: 'job-1' }) };
      const service = new HemaRatingsService(
        { service: { from: vi.fn() } } as never,
        queue as never,
      );

      const result = await service.enqueueSync('actor-1');
      expect(queue.add).toHaveBeenCalledWith(
        'sync',
        expect.objectContaining({ triggeredBy: 'actor-1' }),
        expect.objectContaining({ removeOnComplete: 10 }),
      );
      expect(result).toEqual({ jobId: 'job-1' });
    });

    it('enqueueSync throws when no queue is injected', async () => {
      const service = new HemaRatingsService({ service: { from: vi.fn() } } as never);
      await expect(service.enqueueSync('actor-1')).rejects.toThrow(/queue is not available/);
    });

    it('refreshSingleFighter rejects when the global person has no hema_ratings_id', async () => {
      const personChain = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: 'gp-3', hema_ratings_id: null },
          error: null,
        }),
      };
      const from = makeFromMock({ global_persons: () => personChain });
      const service = new HemaRatingsService({ service: { from } } as never);

      await expect(service.refreshSingleFighter('gp-3')).rejects.toThrow(/no hema_ratings_id/);
    });

    it('checkHealth returns latency + status from a successful probe', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue({ ok: true, status: 200 } as unknown as Response);

      const service = new HemaRatingsService({ service: { from: vi.fn() } } as never);
      const result = await service.checkHealth();
      expect(result.ok).toBe(true);
      expect(result.status).toBe(200);
      expect(typeof result.latencyMs).toBe('number');
      fetchSpy.mockRestore();
    });

    it('checkHealth returns ok=false + error when the upstream throws', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('socket hang up'));

      const service = new HemaRatingsService({ service: { from: vi.fn() } } as never);
      const result = await service.checkHealth();
      expect(result.ok).toBe(false);
      expect(result.status).toBeNull();
      expect(result.error).toContain('socket hang up');
      fetchSpy.mockRestore();
    });
  });
});
