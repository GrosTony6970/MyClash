/**
 * The cascade probe (migration 0237, operator rulings 91 and 92): an Event, a Tournament, a phase
 * and a club delete on COMMITTED rows, whatever order Postgres fires the cascade's triggers in, and
 * every refusal that protects live data still holds.
 *
 * Why it exists. A key whose child and parent both die by cascade from one ancestor was checked as
 * soon as the parent's cascade step ended, and Postgres orders those steps by trigger NAME, which
 * holds an OID as text: an Event delete with one registered Fighter failed on every database, and a
 * Tournament delete failed on some by OID order. 0237 makes those keys checked at commit.
 *
 * Why not inside the RLS probe. That probe seeds and checks in one transaction it rolls back, and
 * Postgres re-checks every key of a row written by the same transaction: a delete of rows seeded in
 * its own transaction tests something no real delete does. This one COMMITS its seed
 * (`packages/db/fixtures/cascade-probe-seed.sql`), tries each delete in a transaction of its own
 * that forces the deferred checks (`SET CONSTRAINTS ALL IMMEDIATE`) before rolling back, then
 * deletes the seed for real, by the club delete it tests.
 *
 * Run it after `pnpm db:migrations:replay`, on the same disposable database. It COMMITS rows, so
 * it runs only when told the database is disposable:
 *   CASCADE_PROBE_DISPOSABLE=1 DATABASE_URL=postgres://… pnpm db:cascade-probe
 *
 * What it checks:
 *   - no key a cascade can trip by trigger order is left: any RESTRICT key, deferrable or not
 *     (Postgres checks RESTRICT at once), and any immediate NO ACTION key, whose child and parent
 *     both die by cascade from one ancestor; and, so an empty scan cannot pass, the same search
 *     without the "immediate" filter finds exactly the deferred keys (the nine of 0237,
 *     `team_slots.person_id` of 0281, the four Team sides of a Match and a forfeit, 0282, the slot
 *     of a line-up, 0296, the slot of a stamp on a hit, two, a card and a protest, 0297, and the
 *     slot of a declared order, 0301);
 *   - each seeded row was written;
 *   - a delete of the Event, the Tournament, the phase and the club succeeds and takes the bouts,
 *     and one of the team Tournament its bout, the bout's line-up and the line-up's slot (0296),
 *     the bout's stamped hit, card and protest (0297) and its declared order (0301);
 *   - a delete of a registration a bout names, a team a bout names (0282's keys checked at commit),
 *     a Slot a line-up, a declared order and a stamp name (0296, 0297, 0301), a person with a registration, the copy a bout holds, a referee skill slots list and a
 *     compensation plan an Event uses is refused (23503) by one of the keys that protect it;
 *   - every path that removes a photo row (its delete and the Event delete, by the API's role too;
 *     the club delete; a TRUNCATE, a cascading one too) queues both its image keys and takes its
 *     report (0252), a Tournament delete only untags it, a second report by the same phone adds no
 *     row, its comment replaces the first and holds 1 to 200 characters (0253), anon reads no
 *     tombstone (0250) and a signed-in reader is refused the read on privilege (0273,
 *     `lib/photo-tombstone-probe.mjs`);
 *   - a photo sent from an account refuses the auth server's delete of that account, erasure's
 *     delete of it queues both keys first, and a photo has one sender and a name of 40 (a phone)
 *     or 200 (an account) characters at most (0254, `lib/photo-account-probe.mjs`);
 *   - a team added while its Tournament's kind changes, and a change of kind while a team is added,
 *     forced to overlap on two connections: the second waits and is refused by the kind trigger
 *     (0281, `lib/team-kind-race.mjs`); a League link requested while a Tournament switches to
 *     team, and the switch while a link is requested, the same way: the second waits and is
 *     refused by the League link trigger (0288); a switch to team while a phase is added, the
 *     same way: the switch waits and is refused by the phase trigger (0289); a double elimination
 *     phase added while a Tournament switches to team, the same way: the phase waits and is
 *     refused by the phase trigger (0290); its Tournaments stay
 *     committed until the club delete, its League is deleted at the end of the races;
 *   - the roster write (0291, `lib/team-roster-probe.mjs`): each named refusal by its prefix and
 *     its JSON detail, a Slot move and a size cut in one call, the same Person named by two teams
 *     at once (one 23505), two teams naming two Persons in opposite order at once (one 23505, no
 *     deadlock), and no web role executes it; its rows go with the club delete;
 *   - a roster save that says what it read (0344, `lib/team-roster-expected-probe.mjs`): a stale one
 *     is refused, also two from one read at once; a logo or a name written in between refuses nothing;
 *   - several teams saved in one call (0346, `lib/save-teams-probe.mjs`): a swap, a chain, names that
 *     change hands; one refusal writes nothing of the list; three races;
 *   - what it keeps (0298, `lib/team-roster-history-probe.mjs`): an unchanged row by its id; a row an
 *     entry names, or of a team with a bout completed, in play, started or past its planned time, is
 *     retired; the others are deleted; what a
 *     force delete leaves; and a hit that names a row while a save or a force delete drops it;
 *   - team rules (0304, `lib/team-rules-probe.mjs`): the ratings a save freezes and keeps, a weapon
 *     change, the acceptances it stores, and what a team or a Person delete takes; "Refresh
 *     ratings" (`lib/team-ratings-refresh-probe.mjs`) writes only members still on their team,
 *     also against a save that removes one at once, or a force delete that releases one;
 *   - the colour swap (0294, 0295, `lib/swap-sides-probe.mjs`): a bout's Fighters, score, rounds, hits
 *     swap in one call, a second gives them back, a held (by no closed forfeit) or gone one refused;
 *     each hit's slot stamps swap with it (0297, `lib/swap-stamps-probe.mjs`);
 *   - the write of who is on the piste (0296, `lib/lineup-write-probe.mjs`): the later tap wins,
 *     or the one that corrects it, on one connection and on two, and a team that is no side of the bout is refused;
 *     no write adds a row to the bout's timeline;
 *   - the duel of a line-up row (0302, `lib/lineup-duel-probe.mjs`): stored, 1 to 11 or none, moved
 *     by a correction or a later tap of the turn, 0 and 12 refused, the old signature gone;
 *   - a bracket re-fill (0300, `lib/lineup-refill-probe.mjs`): a bout whose pair of teams changes
 *     voids its line-ups and the slot ids of its voided hits, a swap, the same pair or a filled empty
 *     side does not, the team moved out is then deleted, and a re-fill and a line-up write at once,
 *     in either order;
 *   - the write of a team bout's declared orders (0301, `lib/orders-write-probe.mjs`): a pair in one
 *     call or none of it, a fault in the second team's rows included (`lib/orders-write-bounds.mjs`),
 *     its own resend answered in its own bout only, a second pair refused, "Enter again" only
 *     before the Start, each refusal by its prefix and detail, the skip mark once, a re-fill voids
 *     the pair, and two pairs, two skips, a skip and a pair, a re-fill and a pair at once;
 *   - the note of a name that enters a bout or a team (0311, `lib/name-arrivals-probe.mjs`): one per
 *     side or member that was not there, none for a colour swap, a cleared side, a completed bout or
 *     a roster saved unchanged; no web role reads or writes one;
 *   - the swap of a referee duty (0312, `lib/referee-duty-swap-probe.mjs`): the new rows keep the
 *     scope, the role and the lock, the change is stored with them, a duty that moved meanwhile is
 *     `gone` or `stale`, and two swaps at once never give one person two duties;
 *   - the writes of a Pool's crew (0336, `lib/referee-role-write-probe.mjs`): a table of every start,
 *     state of the bouts and write against a model of who holds the role on each bout; a bout that has
 *     started keeps its referee, a locked Event or a bout started since writes nothing, a Start being
 *     saved is waited for, and two writes at once run one after the other;
 *   - what auto-assign writes (0338, `lib/referee-auto-assign-probe.mjs`): the old duties go and the new
 *     ones land together, or nothing changes; a plan made on other duties or other bouts is refused,
 *     and two Applies at once, a door that writes a referee and a Start wait for each other;
 *   - somebody taken off the referee list (0339, `lib/referee-off-list-probe.mjs`): their duties and
 *     their list row go together; whoever has refereed a started bout stays, and whoever holds a duty
 *     of a locked Event; a Start and a duty being saved are waited for; a role taken away keeps its one row;
 *   - the pool rounds (0313, `lib/pool-rounds-probe.mjs`): one Pool phase per round, none above the
 *     Tournament's format, no Swiss phase beside several rounds, (since 0327) rounds for a team
 *     Tournament too,
 *     and a change of format and a phase of round 2 at once: the second waits and is refused;
 *   - preparing a pool round (0315, `lib/pool-round-draw-probe.mjs`): one write or none, its Pools
 *     numbered after the rounds before (a drawn round keeps its numbers), a stale plan writes
 *     nothing, the web roles run none of it, and two who prepare at once: the second is refused;
 *   - Generate Pools (0348, 0352, `lib/generate-pools-probe.mjs`): round 1 whole, for Fighters and teams, or
 *     nothing; a redraw that lands writes its history line, and the same call sent twice writes once; a
 *     redraw that fails keeps the old Pools, its refusals change nothing, and its races with
 *     a second press, a draw, a Start and each writer it shares a lock with: one waits, no deadlock;
 *   - Generate Bracket (0351, `lib/generate-bracket-probe.mjs`): the bracket whole, or nothing; a slot
 *     without one of its keys is refused; a redraw that fails keeps the old bracket with its times, pistes
 *     and referees, one that lands writes its history line, and the same call sent twice writes once; its races with a second press, a Start and each writer it shares a lock with, and a
 *     pad's card, which never waits for it;
 *   - drawing a pool round (0315, `lib/pool-round-draw-names-probe.mjs`): the first draw names its
 *     bouts in place, a fought bout is replaced on its piste, time and referee, a draw that fails
 *     leaves nothing, and two draws at once: the second reads `already_drawn`;
 *   - the same draw of a pool round sent twice, its answer lost (0353, `lib/pool-round-again-probe.mjs`): it
 *     writes once, with one history line, also two at once; another write's id is `already_drawn`, and a line
 *     that cannot be written stops the draw;
 *   - pool rounds for teams (0327, `lib/pool-round-team-probe.mjs`): a team Tournament of two
 *     rounds is saved, Swiss and double elimination still refused; a team round seats teams and
 *     names its bouts with teams, never a Registration; a fought team bout drawn again is replaced;
 *   - a reserve takes a seat of a pool round (0316, `lib/pool-seat-reserve-probe.mjs`): her bouts
 *     replaced on their piste, time and referee, a started bout or one with a forfeit or a card by
 *     hand refuses and writes nothing, a Start being saved is waited for, and two reserves at once:
 *     the second reads `gone`, and one reserve into two seats at once: the second reads `taken`;
 *   - reserves, "move up" and levels for teams (0328, `lib/pool-seat-team-probe.mjs`): a reserve
 *     team takes a seat and its bouts, never a Registration; an out or seated team, or a
 *     Registration, is `taken`; the refusals read a team's bouts; a Lower team moves up; a team round
 *     keeps its levels; a Start being saved is waited for;
 *   - the club delete commits, queues the photo's keys, and leaves none of the seeded rows.
 * Each check counts itself; the probe fails when any fails, and when fewer ran than it declares.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import postgres from 'postgres';

import {
  deletesSucceed,
  noKeyTrippableByOrder,
  refusalsHold,
  rowExists,
  tryAndRollBack,
} from './lib/cascade-delete-probe.mjs';
import {
  CLUB,
  EVENT,
  PHASE,
  PLAN,
  REFEREE,
  SEEDED,
  SKILL,
  TOURNAMENT,
} from './lib/cascade-probe-tables.mjs';
import { lineupDuelCases } from './lib/lineup-duel-probe.mjs';
import { lineupRefillCases } from './lib/lineup-refill-probe.mjs';
import { lineupWriteCases } from './lib/lineup-write-probe.mjs';
import { nameArrivalsCases } from './lib/name-arrivals-probe.mjs';
import { ordersWriteCases } from './lib/orders-write-probe.mjs';
import { armouryCallsCases } from './lib/armoury-calls-probe.mjs';
import { drawTeamsCases } from './lib/draw-teams-probe.mjs';
import { generateBracketCases } from './lib/generate-bracket-probe.mjs';
import { generatePoolsCases } from './lib/generate-pools-probe.mjs';
import { refereeDutySwapCases } from './lib/referee-duty-swap-probe.mjs';
import { refereeRoleWriteCases } from './lib/referee-role-write-probe.mjs';
import {
  noTombstoneBeforeDeletes,
  photoTombstoneCases,
  tombstonesAfterClubDelete,
} from './lib/photo-tombstone-probe.mjs';
import { photoAccountCases } from './lib/photo-account-probe.mjs';
import { poolRoundAgainCases } from './lib/pool-round-again-probe.mjs';
import { poolRoundDrawNamesCases } from './lib/pool-round-draw-names-probe.mjs';
import { saveProgrammeCases } from './lib/save-programme-probe.mjs';
import { scheduleChangesCases } from './lib/schedule-changes-probe.mjs';
import { poolRoundDrawCases } from './lib/pool-round-draw-probe.mjs';
import { poolRoundTeamCases } from './lib/pool-round-team-probe.mjs';
import { formatCardsCases } from './lib/format-cards-probe.mjs';
import { poolTiersCases } from './lib/pool-tiers-probe.mjs';
import { poolMoveUpCases } from './lib/pool-move-up-probe.mjs';
import { poolRoundsCases } from './lib/pool-rounds-probe.mjs';
import { poolSeatReserveCases } from './lib/pool-seat-reserve-probe.mjs';
import { poolSeatTeamCases } from './lib/pool-seat-team-probe.mjs';
import { teamKindRaces } from './lib/team-kind-race.mjs';
import { teamRosterExpectedCases } from './lib/team-roster-expected-probe.mjs';
import { teamRosterHistoryCases } from './lib/team-roster-history-probe.mjs';
import { teamRosterCases } from './lib/team-roster-probe.mjs';
import { teamRulesCases } from './lib/team-rules-probe.mjs';
import { teamRatingsRefreshCases } from './lib/team-ratings-refresh-probe.mjs';
import { saveTeamsCases } from './lib/save-teams-probe.mjs';
import { swapSidesCases } from './lib/swap-sides-probe.mjs';
import { swapStampsCases } from './lib/swap-stamps-probe.mjs';

const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) {
  console.error(
    'DATABASE_URL is required and must point at a disposable, freshly replayed database (pnpm db:migrations:replay).',
  );
  process.exit(1);
}
if (process.env['CASCADE_PROBE_DISPOSABLE'] !== '1') {
  console.error(
    'The cascade probe commits rows: set CASCADE_PROBE_DISPOSABLE=1 to say DATABASE_URL names a disposable replay.',
  );
  process.exit(1);
}

const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
const seedPath = fileURLToPath(
  new URL('../packages/db/fixtures/cascade-probe-seed.sql', import.meta.url),
);
const EXPECTED_CHECKS = 832;

let checks = 0;
const failures = [];
function check(label, ok, detail) {
  checks += 1;
  if (!ok) failures.push(`${label}: ${detail}`);
}

const probe = { sql, check };
/** What the photo cases are handed: `tryAndRollBack` on this connection. */
const photoProbe = {
  tryAndRollBack: (statement, after) => tryAndRollBack(probe, statement, after),
  check,
};

async function seedCommitted() {
  if (await rowExists(sql, ['organizations', 'id', CLUB]))
    throw new Error(
      `the seed's club ${CLUB} is already there: a run before left it; replay a fresh database`,
    );
  await sql.begin((tx) => tx.unsafe(readFileSync(seedPath, 'utf8')));
  for (const row of SEEDED) check(`seeded ${row.join(' ')}`, await rowExists(sql, row), 'missing');
}

/**
 * The club delete for real, committed; then the referee's profile, which is no club's. When the
 * club delete is refused (the red this probe exists for), the seed still goes: the bouts and
 * registrations first, by hand, so the next run tests again instead of finding a leftover.
 */
async function seedDeleted() {
  const referee = (tx) => tx`DELETE FROM global_persons WHERE id = ${REFEREE}`;
  try {
    const { count } = await sql.begin(async (tx) => {
      const deleted = await tx`DELETE FROM organizations WHERE id = ${CLUB}`;
      await referee(tx);
      return deleted;
    });
    check('the club delete committed', count === 1, `deleted ${count} clubs`);
  } catch (error) {
    check('the club delete committed', false, error.message);
    await sql.begin(async (tx) => {
      await tx`DELETE FROM match_forfeits WHERE tournament_id = ${TOURNAMENT}`;
      await tx`DELETE FROM matches WHERE phase_id = ${PHASE}`;
      await tx`DELETE FROM registrations WHERE tournament_id = ${TOURNAMENT}`;
      await tx`DELETE FROM tournament_slot_allowed_skills WHERE skill_id = ${SKILL}`;
      await tx`DELETE FROM event_slot_config_default_skills WHERE skill_id = ${SKILL}`;
      await tx`DELETE FROM referee_compensation_event_settings WHERE plan_id = ${PLAN}`;
      await tx`DELETE FROM organizations WHERE id = ${CLUB}`;
      await referee(tx);
    });
  }
}

async function nothingLeft() {
  const left = [];
  for (const row of SEEDED) if (await rowExists(sql, row)) left.push(row.join(' '));
  check('no seeded row left', left.length === 0, left.join('; '));
}

try {
  await noKeyTrippableByOrder(probe);
  await seedCommitted();
  await noTombstoneBeforeDeletes(sql, check);
  try {
    await deletesSucceed(probe);
    await refusalsHold(probe);
    await photoTombstoneCases(photoProbe);
    await photoAccountCases(photoProbe);
    await teamKindRaces({ databaseUrl, watch: sql, check, event: EVENT });
    await teamRosterCases({ databaseUrl, watch: sql, check, event: EVENT });
    await teamRosterExpectedCases({ databaseUrl, watch: sql, check, event: EVENT });
    await teamRosterHistoryCases({ databaseUrl, watch: sql, check, event: EVENT });
    await teamRulesCases({ watch: sql, check, event: EVENT });
    await teamRatingsRefreshCases({ databaseUrl, watch: sql, check, event: EVENT });
    await swapSidesCases(probe);
    await swapStampsCases(probe);
    await lineupWriteCases({ databaseUrl, watch: sql, check, event: EVENT });
    await lineupDuelCases({ watch: sql }, check);
    await lineupRefillCases({ databaseUrl, watch: sql, check, event: EVENT });
    await ordersWriteCases({ databaseUrl, watch: sql, check, event: EVENT });
    await armouryCallsCases({ databaseUrl, watch: sql, check, event: EVENT });
    await drawTeamsCases({ databaseUrl, watch: sql, check, event: EVENT });
    await saveTeamsCases({ databaseUrl, watch: sql, check, event: EVENT });
    await nameArrivalsCases({ watch: sql, check, event: EVENT });
    await refereeDutySwapCases({ databaseUrl, watch: sql, check, event: EVENT });
    await refereeRoleWriteCases({ databaseUrl, watch: sql, check, event: EVENT });
    await poolRoundsCases({ databaseUrl, watch: sql, check, event: EVENT });
    await poolRoundDrawCases({ databaseUrl, watch: sql, check, event: EVENT });
    await generatePoolsCases({ databaseUrl, watch: sql, check, event: EVENT });
    await generateBracketCases({ databaseUrl, watch: sql, check, event: EVENT });
    await poolTiersCases({ watch: sql, check, event: EVENT });
    await poolRoundDrawNamesCases({ databaseUrl, watch: sql, check, event: EVENT });
    await poolRoundAgainCases({ databaseUrl, watch: sql, check, event: EVENT });
    await poolRoundTeamCases({ watch: sql, check, event: EVENT });
    await poolSeatReserveCases({ databaseUrl, watch: sql, check, event: EVENT });
    await poolMoveUpCases({ databaseUrl, watch: sql, check, event: EVENT });
    await poolSeatTeamCases({ databaseUrl, watch: sql, check, event: EVENT });
    await formatCardsCases({ watch: sql, check, event: EVENT });
    await saveProgrammeCases({ databaseUrl, watch: sql, check, event: EVENT });
    await scheduleChangesCases({ databaseUrl, watch: sql, check, event: EVENT });
  } finally {
    await seedDeleted();
    await tombstonesAfterClubDelete(sql, check);
  }
  await nothingLeft();
  if (checks !== EXPECTED_CHECKS)
    failures.push(
      `ran ${checks} checks, declares ${EXPECTED_CHECKS}: a case stopped early or grew`,
    );
  if (failures.length > 0) {
    console.error(`Cascade probe FAILED (${failures.length}):\n  - ${failures.join('\n  - ')}`);
    process.exitCode = 1;
  } else {
    console.log(
      `Cascade probe passed: ${checks} checks; an Event, a Tournament, a phase and a club delete on committed rows, every refusal that protects live data holds, every path that removes a photo queues its images, a team and a change of kind at once leave a Tournament of one kind, a League link and a switch to team at once leave no live link to a team Tournament, a phase and a switch to team at once leave no phase on a Tournament that changed kind, a double elimination phase and a switch to team at once leave no double elimination on a team Tournament, the roster write replaces a whole roster or refuses by name and two saves at once never deadlock, it and a force delete keep every row an entry names, the colour swap moves a bout's Fighters and every hit and its slot stamps with them in one call, the later tap of who is on the piste is the one stored and is no row of the timeline, a bracket re-fill voids every line-up of the bout, a team bout's declared orders are stored whole or refused by name, a name that enters a bout or a team is noted once, two swaps of a referee at once never give one person two duties, every write of a Pool's crew leaves on each bout who was asked and a started bout its referee, auto-assign writes the plan it showed or nothing, whoever has refereed stays on the list, a Pool phase fits its Tournament's format and a change of format waits for a phase being written, Generate Pools writes every Pool or none, and Generate Bracket the whole bracket or nothing.`,
    );
  }
} catch (error) {
  console.error(`Cascade probe could not run: ${error.message}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
