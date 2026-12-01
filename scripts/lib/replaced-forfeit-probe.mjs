/**
 * Check 27 of the RLS probe (`scripts/db-rls-probe.mjs`): seating a reserve closes the forfeit of
 * the Fighter they replace (migration 0295, operator ruling 1215).
 *
 * On the seed's bout (its own forfeit is voided, so it has no live record). Each case is written AS
 * THE OWNER in a savepoint rolled back:
 *   - a closed record leaves the bout its one live record: the reserve's is taken, a third is
 *     refused by `match_forfeits_one_active_per_match`;
 *   - two live records are refused by that index, as before 0295;
 *   - a record that names its reserve and is not closed is refused by
 *     `match_forfeits_replaced_is_closed`; a closed one whose reserve's Registration is gone stays
 *     closed, so the bout still holds one live record;
 *   - a closed record is still the cause of its Fighter's status (`fighter_status_under`), and a
 *     voided one is not.
 */

import { BOUT, errorOf, isolated, TOURNAMENT } from './match-rules-probe-kit.mjs';
import { FIGHTER, NOW, RULES } from './fighter-status-probe-kit.mjs';

const RESERVE = 'c0f00000-0000-4000-8000-00000000000a';
const ONE_LIVE = 'match_forfeits_one_active_per_match';
const CLOSED = 'match_forfeits_replaced_is_closed';

/** A record on the seed's bout: `fighter` forfeits to `winner`. */
const record = (
  sp,
  fighter,
  winner,
  { replacedBy = null, replacedAt = null, outcome = null } = {},
) =>
  sp`INSERT INTO match_forfeits (match_id, tournament_id, forfeiting_registration_id,
                                 winner_registration_id, reason, score_policy, fighter_outcome,
                                 replacement_registration_id, replaced_at)
     VALUES (${BOUT}, ${TOURNAMENT}, ${fighter}, ${winner}, 'injury', 'fixed_loss', ${outcome},
             ${replacedBy}, ${replacedAt})`;

const closed = (sp, over = {}) =>
  record(sp, FIGHTER, RESERVE, { replacedBy: RESERVE, replacedAt: NOW, ...over });

const CASES = [
  { what: 'a closed record beside no other', refusedBy: null, write: (sp) => closed(sp) },
  {
    what: "the reserve's record beside the closed one",
    refusedBy: null,
    write: async (sp) => {
      await closed(sp);
      await record(sp, RESERVE, FIGHTER);
    },
  },
  {
    what: 'a second live record beside a closed one',
    refusedBy: ONE_LIVE,
    write: async (sp) => {
      await closed(sp);
      await record(sp, RESERVE, FIGHTER);
      await record(sp, FIGHTER, RESERVE);
    },
  },
  {
    what: 'two live records',
    refusedBy: ONE_LIVE,
    write: async (sp) => {
      await record(sp, FIGHTER, RESERVE);
      await record(sp, RESERVE, FIGHTER);
    },
  },
  {
    what: 'a record that names its reserve and is not closed',
    refusedBy: CLOSED,
    write: (sp) => record(sp, FIGHTER, RESERVE, { replacedBy: RESERVE }),
  },
  {
    what: 'a closed record whose reserve is gone',
    refusedBy: null,
    write: async (sp) => {
      await closed(sp);
      await record(sp, RESERVE, FIGHTER);
      await sp`UPDATE match_forfeits SET replacement_registration_id = NULL
                WHERE replacement_registration_id = ${RESERVE}`;
    },
  },
];

async function statusOf(sp) {
  const [row] = await sp`
    SELECT status FROM fighter_status_under(${FIGHTER}, ${sp.json(RULES)}, 'registered')`;
  return row.status;
}

async function statusFailures(tx) {
  const failures = [];
  await isolated(tx, async (sp) => {
    await closed(sp, { outcome: 'disqualified' });
    const standing = await statusOf(sp);
    await sp`UPDATE match_forfeits SET voided_at = ${NOW} WHERE replaced_at IS NOT NULL`;
    const voided = await statusOf(sp);
    if (standing !== 'disqualified' || voided !== 'registered')
      failures.push(
        `check 27: a closed record's Fighter reads ${standing}, and ${voided} once it is voided`,
      );
  });
  return failures;
}

/** What is wrong, as sentences; none when all is right. */
export async function replacedForfeitFailures(tx) {
  const failures = await statusFailures(tx);
  for (const { what, refusedBy, write } of CASES) {
    const error = await errorOf(tx, async (sp) => {
      await write(sp);
      // The Registration keys are checked at commit (0237): forced here, inside the savepoint.
      await sp`SET CONSTRAINTS ALL IMMEDIATE`;
    });
    if (!refusedBy && error) {
      failures.push(`check 27: ${what} is refused: ${error.message}`);
    } else if (refusedBy && error?.constraint_name !== refusedBy) {
      failures.push(
        `check 27: ${what} is not refused by ${refusedBy} (${error ? error.message : 'taken'})`,
      );
    }
  }
  return failures;
}
