/**
 * "Save and accept" writes the audit line "Accept as it is" writes (slice 7a, Call 45): one helper,
 * `writeAcceptanceAudit`, on both doors. The real `replaceMembers` over the composition fixtures.
 *
 * The story: Marc's team Tournament asks for at least 3 of one Club on the seats. Paris names Paul
 * and Rose of Paris and Victor of Lille, and Marc saves it accepting the Club rule.
 */
import { describe, expect, it } from 'vitest';
import { writesTo, type ChainResult } from '../../common/testing/supabase-chain';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  asRead,
  bodyOf,
  PARIS,
  setup,
  shown,
  T,
  USER,
  type World,
} from './teams.members.composition.fixtures';

const CLUBS: World = {
  tournament: { team_rules: [{ kind: 'club_same', min: 3 }] },
  teams: [{ id: PARIS, size: 3, seats: [] }],
};
const PARIS_BODY = bodyOf(3, ['paul', 'rose', 'victor']);
const FAILED: ChainResult = { data: null, error: { code: '57014', message: 'secret' } as never };

const SHOWN = [shown('club_same', { best: 2, min: 3 })];

function save(world: World, accept?: typeof SHOWN) {
  const { db, teams } = setup(world);
  return {
    db,
    saved: teams.replaceMembers(T, PARIS, asRead(world, PARIS, { ...PARIS_BODY, accept }), USER),
  };
}

describe('"Save and accept" and the audit log (Call 45)', () => {
  it('writes the line of "Accept as it is": the Tournament, the team by name, the kinds', async () => {
    const { db, saved } = save(CLUBS, SHOWN);
    expect((await saved).composition?.verdict).toBe('accepted');
    expect(writesTo(db, 'audit_log').map((write) => write.row)).toEqual([
      {
        actor_user_id: USER,
        action: 'tournament.team_rules.accept',
        entity_type: 'tournament',
        entity_id: T,
        payload_json: { team: 'Paris', kinds: ['club_same'] },
      },
    ]);
  });

  it('a save that accepts nothing writes no audit line', async () => {
    const { db, saved } = save({ ...CLUBS, tournament: { team_rules: [] } });
    await saved;
    expect(writesTo(db, 'audit_log')).toEqual([]);
  });

  it('a failed audit write: the save stands, and the log says so in words', async () => {
    const said = warningsOf('TeamAcceptanceAudit');
    const { db, saved } = save({ ...CLUBS, audit: FAILED }, SHOWN);
    expect((await saved).composition?.verdict).toBe('accepted');
    expect(db.rpc).toHaveBeenCalledTimes(1);
    expect(said()).toEqual([
      `The acceptance audit of team ${PARIS} of Tournament ${T} was not written ` +
        '(query_canceled (57014)): kinds club_same',
    ]);
  });
});
