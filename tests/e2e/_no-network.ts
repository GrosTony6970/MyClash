import { randomUUID } from 'node:crypto';
import type { Api } from './_api';
import { ensureRoster, openForScoring } from './_bracket';

/** What the Event of story 75 (the public app with no network) holds. */

/** Puts the account on the Event's roster: the save claims the row for whoever holds the address. */
export async function enter(api: Api, eventId: string, email: string) {
  await api.ok(
    await api.post(`events/${eventId}/persons`, {
      data: { givenName: 'Fia', familyName: 'Offline', email },
    }),
  );
}

/** A published Tournament of two Fighters, their Pool bout in play, red ahead 3 to 0. */
export async function aBoutInPlay(api: Api, eventId: string): Promise<{ id: string }> {
  const fighters = await ensureRoster(api, eventId, [
    { givenName: 'Ines', familyName: 'Offline' },
    { givenName: 'Leo', familyName: 'Offline' },
  ]);
  const tournament = await api.json<{ id: string }>(
    await api.post(`events/${eventId}/tournaments`, {
      data: { name: 'Longsword Cup', slug: 'longsword-cup', weapon: 'longsword', color: 'red' },
    }),
  );
  for (const { id } of fighters)
    await api.ok(
      await api.post(`tournaments/${tournament.id}/registrations`, { data: { personId: id } }),
    );
  await api.ok(await api.post(`tournaments/${tournament.id}/publish`, { data: {} }));
  await api.ok(
    await api.post(`tournaments/${tournament.id}/generate-pools`, { data: { poolCount: 1 } }),
  );
  const [pool] = await api.json<{ matches: { id: string }[] }[]>(
    await api.get(`tournaments/${tournament.id}/pools-with-matches`),
  );
  const match = pool!.matches[0];
  // On a piste: "Live now" tells of the pistes.
  const lice = await api.json<{ id: string }>(
    await api.post(`events/${eventId}/lices`, { data: { name: 'Piste 1' } }),
  );
  await api.ok(await api.patch(`matches/${match!.id}/schedule`, { data: { liceId: lice.id } }));
  await openForScoring(api, match!.id);
  await api.ok(
    await api.post(`matches/${match!.id}/exchanges`, {
      data: {
        clientUuid: randomUUID(),
        sequence: 1,
        type: 'clean',
        occurredAt: new Date().toISOString(),
        clockTimeMs: 4_000,
        firstStrikerColor: 'red',
        firstStrikeValue: 3,
      },
    }),
  );
  return match!;
}

/** A published team Tournament with one team, Lyon. */
export async function aTeam(api: Api, eventId: string) {
  const tournament = await api.json<{ id: string }>(
    await api.post(`events/${eventId}/tournaments`, {
      data: {
        name: 'Team Cup',
        slug: 'team-cup',
        weapon: 'longsword',
        color: 'blue',
        entrantKind: 'team',
        teamDefaultSize: 3,
      },
    }),
  );
  await api.ok(
    await api.post(`tournaments/${tournament.id}/teams`, { data: { name: 'Lyon', seed: 1 } }),
  );
  await api.ok(await api.post(`tournaments/${tournament.id}/publish`, { data: {} }));
}
