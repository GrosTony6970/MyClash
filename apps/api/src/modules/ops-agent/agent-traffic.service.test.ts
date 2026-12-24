import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AgentTrafficService } from './agent-traffic.service';
import { maskTraffic } from './mask-traffic';

// Ops dashboard slice 8: how busy MyClash was. The mask passes numbers, times and the words of our own
// lists; a field it does not know, a router, a path or an address never.

const NOW = new Date('2026-12-20T05:05:00.000Z');
const FROM = '2026-12-19T09:21:00.000Z';
const TO = '2026-12-19T09:33:00.000Z';
const counts = (requests: number) => ({ requests, gets: requests, slow: 1, errors: 2 });
const HOUR = {
  hour: '2026-12-19T09:00:00.000Z',
  read: 60,
  marked: 0,
  cpu: 91,
  memory: 58,
  nearest: { service: 'web-public', percent: 96, processors: 1 },
  sites: {
    public: counts(6000),
    api: counts(2000),
    admin: counts(400),
    staff: counts(300),
    marketing: counts(200),
    other: counts(100),
  },
};
const DAY = {
  day: '2026-12-19',
  read: 1440,
  ...counts(90_000),
  peakHour: HOUR.hour,
  peakRequests: 9000,
  cpu: 91,
  memory: 58,
};
const STRAIN = { from: FROM, to: TO, minutes: 12, reasons: ['processor', 'slow'] };
const ANSWER = {
  generatedAt: NOW.toISOString(),
  since: '2026-12-01T10:00:00.000Z',
  hours: [HOUR],
  days: [DAY],
  strains: [STRAIN],
};
const mask = (answer: unknown, told = {}) => maskTraffic(answer, told, NOW);
const changed = (change: (answer: typeof ANSWER) => void) => {
  const answer = structuredClone(ANSWER);
  change(answer);
  return mask(answer);
};

describe('maskTraffic', () => {
  it('passes the whole answer, and whether he was told', () => {
    expect(mask(ANSWER)).toEqual({
      ...ANSWER,
      read: 'ok',
      strains: [{ ...STRAIN, told: false }],
    });
    const notice = { toldAt: '2026-12-19T09:35:00.000Z', tries: 0, triedAt: '' };
    expect(mask(ANSWER, { [FROM]: notice }).strains[0]!.told).toBe(true);
    // An alarm for another strain, however close, tells nothing of this one (ruling 1635).
    expect(mask(ANSWER, { '2026-12-19T09:00:00.000Z': notice }).strains[0]!.told).toBe(false);
    expect(mask(ANSWER, { [FROM]: { ...notice, toldAt: null } }).strains[0]!.told).toBe(false);
  });

  it('passes no field it does not know, at any depth', () => {
    const marked = structuredClone(ANSWER) as unknown as Record<string, unknown>;
    const plant = (value: unknown): void => {
      if (value === null || typeof value !== 'object') return;
      for (const inner of Object.values(value)) plant(inner);
      if (!Array.isArray(value)) (value as Record<string, unknown>)['marker'] = 'marker';
    };
    plant(marked);
    expect(JSON.stringify(mask(marked))).not.toContain('marker');
  });

  it('passes no word that is not on our lists', () => {
    const answer = changed((a) => {
      a.hours[0]!.nearest.service = 'dockhand';
      a.strains[0]!.reasons = ['processor', '203.0.113.9'];
    });
    expect(answer.hours[0]!.nearest).toBeNull();
    expect(answer.strains[0]!.reasons).toEqual(['processor']);
    expect(changed((a) => (a.days[0]!.day = '/pass/SECRET')).days).toEqual([]);
  });

  it('a figure of an odd shape is not read, never 0', () => {
    const answer = changed((a) => {
      a.hours[0]!.cpu = 'high' as never;
      a.hours[0]!.sites.admin.requests = -4;
    });
    expect(answer.hours[0]).toMatchObject({ cpu: null, sites: null, memory: 58 });
  });

  it('knows the sites and the reasons of the runner, word for word', () => {
    const source = (file: string) =>
      readFileSync(path.resolve(__dirname, '../../../../../infra/ops-runner', file), 'utf8');
    const sites = /SITES = Object\.freeze\(\[([^\]]*)\]/.exec(source('traffic-counts.mjs'))![1]!;
    expect([...sites.matchAll(/'(\w+)'/g)].map((m) => m[1])).toEqual(Object.keys(HOUR.sites));
    const reasons = [...source('traffic-strain.mjs').matchAll(/&& '(\w+)'/g)].map((m) => m[1]);
    expect(
      changed((a) => (a.strains[0]!.reasons = reasons as string[])).strains[0]!.reasons,
    ).toEqual(reasons);
    expect(reasons).toHaveLength(4);
  });
});

describe('AgentTrafficService', () => {
  function build(body: unknown, told: unknown = { read: 'not_checked' }) {
    const fetchImpl = vi.fn(async (_url: string | URL | Request) =>
      body === undefined
        ? new Response('{"error":"marker-error"}', { status: 500 })
        : new Response(JSON.stringify(body)),
    );
    const service = new AgentTrafficService(
      { readTraffic: () => Promise.resolve(told as never) },
      { opsRunnerUrl: 'http://runner', opsRunnerSecret: 's', fetchImpl: fetchImpl as never },
    );
    return { service, fetchImpl };
  }

  it('asks the runner, and says who was told', async () => {
    const state = { [FROM]: { toldAt: TO, tries: 0, triedAt: TO } };
    const { service, fetchImpl } = build(ANSWER, { read: 'ok', state });
    const answer = await service.read(NOW);
    expect(String(fetchImpl.mock.calls[0]![0])).toBe('http://runner/traffic');
    expect([answer.read, answer.strains[0]!.told]).toEqual(['ok', true]);
  });

  it('a runner that does not answer is not read, with no text of the fault', async () => {
    for (const body of [undefined, { hours: 'x' }, []]) {
      const answer = await build(body, { read: 'unreadable' }).service.read(NOW);
      expect(answer).toEqual({
        generatedAt: NOW.toISOString(),
        read: 'failed',
        since: null,
        hours: [],
        days: [],
        strains: [],
      });
    }
    // Not known whether he was told: then he was not.
    const answer = await build(ANSWER, { read: 'unreadable' }).service.read(NOW);
    expect(answer.strains[0]!.told).toBe(false);
  });
});
