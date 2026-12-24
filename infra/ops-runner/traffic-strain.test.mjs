/** When the server is strained (ops dashboard slice 8, ruling 1639): each limit, just under and over. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LIMITS, strainOf, sustained } from './traffic-strain.mjs';
import { SLOT, calm, run, sites } from './traffic.fixtures.mjs';

const why = (more, n = 10) => strainOf(run(SLOT, n, more), SLOT);
/** 10 minutes whose requests are these in all, spread evenly. */
const total = (requests, more = {}) =>
  why((i) => ({
    sites: sites(i === 0 ? requests : 0, i === 0 ? more : {}),
  }));

describe('a strain', () => {
  it('is the ruling’s four limits', () => {
    assert.deepEqual(LIMITS, {
      processorPercent: 85,
      memoryPercent: 90,
      slowPercent: 5,
      errorPercent: 2,
      enoughRequests: 500,
    });
    assert.deepEqual([why({ cpu: 85 }), why({ cpu: 86 })], [[], ['processor']]);
    assert.deepEqual([why({ memory: 90 }), why({ memory: 91 })], [[], ['memory']]);
    assert.deepEqual([total(1000, { slow: 50 }), total(1000, { slow: 51 })], [[], ['slow']]);
    assert.deepEqual([total(1000, { errors: 20 }), total(1000, { errors: 21 })], [[], ['errors']]);
    assert.deepEqual(why({ cpu: 95, memory: 95 }), ['processor', 'memory']);
  });

  it('lasts 10 minutes: one calm minute among them and it is none', () => {
    assert.deepEqual(
      why((i) => ({ cpu: i === 4 ? 60 : 99 })),
      [],
    );
    // The minutes before the 10 do not count.
    assert.deepEqual(strainOf([calm(SLOT - 10), ...run(SLOT, 10, { cpu: 99 })], SLOT), [
      'processor',
    ]);
  });

  it('needs enough requests, and a share of the reads: slow uploads are not slow answers', () => {
    assert.deepEqual([total(499, { slow: 499 }), total(500, { slow: 500 })], [[], ['slow']]);
    assert.deepEqual([total(499, { errors: 99 }), total(500, { errors: 99 })], [[], ['errors']]);
    assert.deepEqual(total(5000, { gets: 499, slow: 499 }), []);
  });

  it('bears two minutes that were not read, and not three', () => {
    const missing = (n) => why((i) => ({ cpu: i > 0 && i <= n ? null : 99 }));
    assert.deepEqual([missing(2), missing(3)], [['processor'], []]);
    // The first of the 10 must be read: 9 minutes are not 10.
    assert.deepEqual(
      why((i) => ({ cpu: i === 0 ? null : 99 })),
      [],
    );
    // A runner that has just started.
    assert.deepEqual(why({ cpu: 99 }, 9), []);
    // Minutes that are not there at all are not read either.
    const gone = (n) => run(SLOT, 10, { cpu: 99 }).filter((_, i) => i === 0 || i > n);
    assert.deepEqual([strainOf(gone(2), SLOT), strainOf(gone(3), SLOT)], [['processor'], []]);
  });

  it('is seen by its own reason when Traefik says nothing', () => {
    assert.deepEqual(why({ cpu: 99, sites: null }), ['processor']);
    const few = (n) => why((i) => ({ sites: i > 0 && i <= n ? null : sites(100, { slow: 50 }) }));
    assert.deepEqual([few(2), few(3)], [['slow'], []]);
  });

  it('is never a deploy’s or a restore’s', () => {
    assert.deepEqual(
      why((i) => ({ cpu: 99, marked: i === 0 })),
      [],
    );
  });
});

describe('the container closest to its own limit', () => {
  const of = (...lists) =>
    sustained(
      run(SLOT, 10, (i) => ({ containers: lists[i % lists.length] })),
      SLOT,
    );
  const one = (service, percent, processors = 1) => ({ service, percent, processors });

  it('is the one that stayed there, not the one that jumped', () => {
    assert.deepEqual(
      of([one('web-public', 96), one('api', 100, 2)], [one('web-public', 92), one('api', 3, 2)]),
      one('web-public', 92),
    );
  });

  it('is nobody after a deploy, or with too few readings', () => {
    assert.equal(
      sustained(
        run(SLOT, 10, (i) => ({ marked: i === 9 })),
        SLOT,
      ),
      null,
    );
    assert.equal(sustained(run(SLOT, 7), SLOT), null);
    assert.equal(sustained(run(SLOT, 10, { containers: null }), SLOT), null);
  });
});
