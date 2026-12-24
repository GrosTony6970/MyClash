import 'reflect-metadata';
import { NotFoundException, ParseUUIDPipe } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrganizationsService } from '../organizations/organizations.service';
import { HeadToHeadController } from './head-to-head.controller';
import { bout, DUPONT, MARTIN, MEMBER, worldOf } from './head-to-head.fixtures';
import { HeadToHeadService } from './head-to-head.service';

/** Who may ask for the bouts of two Fighters (rulings 81-83, 174). The checks run for real. */

afterEach(() => {
  vi.restoreAllMocks();
});

const req = (user?: string) =>
  ({
    headers: {},
    cookies: {},
    identity: user ? { kind: 'claimed', userId: user, email: null } : { kind: 'anonymous' },
    staffSession: null,
  }) as never;

function door() {
  const db = worldOf({
    bouts: [
      bout('in a draft Tournament', 'draft-tournament', MARTIN, DUPONT),
      bout('in a test Event', 'test-event', MARTIN, DUPONT),
    ],
  });
  const supabase = { service: db.service } as never;
  const service = new HeadToHeadService(supabase);
  const ofBout = vi.spyOn(service, 'ofBout');
  const orgs = new OrganizationsService(supabase);
  return { controller: new HeadToHeadController(service, supabase, orgs), ofBout };
}

describe('GET matches/:id/head-to-head', () => {
  it('takes its id through ParseUUIDPipe', () => {
    const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, HeadToHeadController, 'ofBout') as Record<
      string,
      { pipes: unknown[] }
    >;
    expect(Object.values(args).some((arg) => arg.pipes.includes(ParseUUIDPipe))).toBe(true);
  });

  it('answers a public bout to anyone, signed out included', async () => {
    const answer = await door().controller.ofBout('met', req());
    expect(answer).toMatchObject({ shown: true, nameA: 'Martin', count: { meetings: 1 } });
  });

  it.each(['in a draft Tournament', 'in a test Event'])(
    'answers a bout %s as an unknown one, and asks nothing about its Fighters',
    async (id) => {
      const { controller, ofBout } = door();
      await expect(controller.ofBout(id, req())).rejects.toEqual(
        new NotFoundException('Match not found'),
      );
      expect(ofBout).not.toHaveBeenCalled();
    },
  );

  it('answers a hidden bout to a member of its club, with the public bouts only', async () => {
    const answer = await door().controller.ofBout('in a draft Tournament', req(MEMBER));
    expect(answer).toMatchObject({ shown: true, lines: [{ matchId: 'met' }] });
  });
});

describe('GET fighters/:slug/versus/:otherSlug', () => {
  it('answers the two addresses it was given, the first as A', async () => {
    const answer = await door().controller.ofFighters('dupont', 'martin');
    expect(answer).toMatchObject({ shown: true, nameA: 'Dupont', nameB: 'Martin' });
  });
});
