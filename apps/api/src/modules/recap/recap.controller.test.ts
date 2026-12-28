/** `GET me/events/:eventId/recap`: who has a recap, who has none yet, and who is told nothing. */
import { HttpException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { cardOf, longswordAt, readyOf, recapWorld as world } from './fighter.fixtures';
import { boutRow, dutyRow, eventRow, OPEN, tournament } from './recap.fixtures';
import { RecapController } from './recap.controller';

beforeEach(() => quietFailedCalls());

describe('who has one', () => {
  it('is not ready while her Tournament runs', async () => {
    const { placements, recapOf } = world((tables) => {
      const running = longswordAt(eventRow(), 't-longsword', 'running');
      tables.registrations.rows[0]!.tournaments = running;
    });
    expect(await recapOf()).toEqual({ ready: false });
    expect(placements.of).not.toHaveBeenCalled();
  });

  it('is not ready for somebody on the roster who did nothing', async () => {
    const { recapOf } = world((tables) => (tables.registrations.rows = []));
    expect(await recapOf()).toEqual({ ready: false });
  });

  it('is not ready for a referee whose bout is to come, though no roster names them', async () => {
    const { recapOf } = world((tables) => {
      tables.global_persons.rows.push({ id: 'gp-anna', claimed_by_user_id: 'u-anna' });
      tables.referee_assignments.rows = [dutyRow('d-anna', 'gp-anna')];
      const planned = tournament('t-sabre', 'running');
      tables.matches.rows.push(boutRow('m-crew', planned, {}, { status: 'scheduled' }));
    });
    expect(await recapOf('u-anna')).toEqual({ ready: false });
  });

  it('names a referee who is on no roster from their profile', async () => {
    const { recapOf } = world((tables) => {
      tables.global_persons.rows.push({
        id: 'gp-anna',
        claimed_by_user_id: 'u-anna',
        given_name: 'Anna',
        family_name: 'Roussel',
        photo_url: '/storage/v1/anna.webp',
        clubs: { name: 'Dijon AMHE' },
      });
      tables.referee_assignments.rows = [dutyRow('d-anna', 'gp-anna')];
      tables.matches.rows.push(boutRow('m-crew', tournament('t-sabre', 'completed')));
    });
    const answer = await recapOf('u-anna');
    expect(cardOf(answer, 'crew')).toMatchObject({ piste: 1, bouts: 1 });
    expect(readyOf(answer).person).toEqual({
      givenName: 'Anna',
      familyName: 'Roussel',
      club: 'Dijon AMHE',
      photoUrl: '/storage/v1/anna.webp',
    });
  });

  it('an unknown Event, a draft, a test Event and a stranger are the same 404', async () => {
    const refusalOf = async (asked: Promise<unknown>) => {
      const error = await asked.then(
        () => undefined,
        (reason: unknown) => reason,
      );
      if (!(error instanceof HttpException)) throw new Error('not refused');
      return { status: error.getStatus(), body: error.getResponse() };
    };
    const hidden = (over: object) =>
      world((tables) => Object.assign(tables.events.rows[0]!, over)).recapOf();
    const refusals = await Promise.all([
      refusalOf(world((tables) => (tables.events.rows = [])).recapOf()),
      refusalOf(hidden({ status: 'draft' })),
      refusalOf(hidden({ event_kind: 'test' })),
      refusalOf(world().recapOf('u-stranger')),
    ]);
    expect(refusals[0]).toMatchObject({
      status: 404,
      body: { message: `Event "${OPEN}" not found` },
    });
    for (const refusal of refusals) expect(refusal).toEqual(refusals[0]);
  });

  it('with no login it is a 401, and nothing is read', async () => {
    const { db, service } = world();
    const controller = new RecapController(service, db as never);
    const signedOut = { headers: {}, cookies: {} } as never;
    await expect(controller.recap(OPEN, signedOut)).rejects.toMatchObject({ status: 401 });
    expect(db.from).not.toHaveBeenCalled();
  });

  it('with a login it is the caller’s own', async () => {
    const { db, service } = world();
    const recapOf = vi.spyOn(service, 'recapOf').mockResolvedValue({ ready: false });
    const supabase = { ...db, getAuthUser: async (token: string) => ({ id: token }) };
    const controller = new RecapController(service, supabase as never);
    const signedIn = { headers: { authorization: 'Bearer u-lea' }, cookies: {} } as never;
    expect(await controller.recap(OPEN, signedIn)).toEqual({ ready: false });
    expect(recapOf).toHaveBeenCalledWith('u-lea', OPEN, expect.any(Date));
  });
});
