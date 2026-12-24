/**
 * The bouts between two fighters (`GET /matches/:id/head-to-head`), for `e2e-server-api-stub.mjs`.
 *
 * `bout-1` is over: it is in its own list, with an older club bout, `bout-nameless`, whose page the
 * stub has too, so a story can open it. Every other bout has nothing to show.
 */
const line = (matchId, more) => ({
  matchId,
  eventSlug: 'test-event',
  eventName: 'Open de Lyon',
  eventDate: '2026-03-14',
  tournamentName: 'Longsword Open',
  weapon: 'longsword',
  fought: true,
  club: false,
  scoreA: 5,
  scoreB: 3,
  result: 'a',
  ...more,
});

export function headToHeadAnswer(boutId) {
  if (boutId !== 'bout-1') return { shown: false };
  return {
    shown: true,
    nameA: 'Jean Dupont',
    nameB: 'Paul Martin',
    count: { meetings: 1, winsA: 1, winsB: 0, draws: 0, doubleLosses: 0 },
    lines: [
      line('bout-1'),
      line('bout-nameless', {
        eventName: 'Soirée du club',
        eventDate: '2025-11-02',
        club: true,
        scoreA: 4,
        scoreB: 6,
        result: 'b',
      }),
    ],
  };
}
