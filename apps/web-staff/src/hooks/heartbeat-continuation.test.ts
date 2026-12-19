import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';

import { isCallerRefused, noteCallerTaken } from '../offline/caller-refusal';
import { heardBeat, shouldKeepBeating } from './heartbeat-continuation';

/**
 * Anna's PIN was reset between two bouts. Her tablet sends no hit, but it beats every 20 s: the
 * beat's 401 is the first word that her session ended (ruling 1051). Heard, the pad reads no 404
 * of a bout as "gone" (`readBout`).
 */
describe('heardBeat', () => {
  beforeEach(() => noteCallerTaken());

  it('notes the caller refused on a 401, and stops the beat', () => {
    expect(heardBeat(401)).toBe(false);
    expect(isCallerRefused()).toBe(true);
  });

  it.each([200, 403, 500, 503])('notes nothing on a %i', (status) => {
    expect(heardBeat(status)).toBe(shouldKeepBeating(status));
    expect(isCallerRefused()).toBe(false);
  });

  it('is what the beat hears (`useHeartbeat`, a hook no test can run)', () => {
    const hook = readFileSync(join(__dirname, 'useHeartbeat.ts'), 'utf8');
    expect(hook).toContain('return heardBeat(res.status);');
  });
});

describe('shouldKeepBeating', () => {
  // THE REGRESSION. The hook never read the response, so a tablet on /login
  // POSTed a heartbeat every 20s forever and collected a 401 every time. At the
  // venue that is 3 refusals a minute per open tab, from one NAT'd address.
  it.each([401, 403])('stops on %i — no session, and retrying cannot make one', (status) => {
    expect(shouldKeepBeating(status)).toBe(false);
  });

  it('keeps beating on success', () => {
    expect(shouldKeepBeating(200)).toBe(true);
  });

  // A restarting API, a server fault, and the service worker's synthetic
  // offline answer. All temporary — giving up on them would leave the
  // organiser's Live board blind to a tablet that is working fine.
  it.each([500, 502, 503])('keeps beating on %i — temporary, not a verdict', (status) => {
    expect(shouldKeepBeating(status)).toBe(true);
  });

  // 404 is a deploy skew, not an authentication answer: the route moved or the
  // tablet is running an older bundle. Beating on costs one request per 20s and
  // recovers on its own once the two agree.
  it('keeps beating on 404', () => {
    expect(shouldKeepBeating(404)).toBe(true);
  });
});
