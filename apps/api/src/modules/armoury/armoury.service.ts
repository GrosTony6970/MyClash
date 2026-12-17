import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import {
  INITIATIVE_FACES,
  nextTieRollers,
  queueOf,
  type ArmouryCallView,
  type CallRollKind,
  type CallSeat,
} from '@myclash/types/armoury';
import { insertAuditLog } from '../../common/audit-log';
import { databaseFailed } from '../../common/database-failed';
import { OperationalUnavailableException } from '../../common/operational-exception';
import { SupabaseService } from '../supabase/supabase.service';
import { facesOf, WEAPON_FACES_PER_SEAT } from './armoury-dice';
import { armouryViewOf, callRowOf, callViewRead } from './armoury-reads';
import { armouryRefused, facesSpent } from './armoury-refusals';
import type { RollRow } from './armoury-view';
import type { RollAction, SeatRef } from './dto/armoury.dto';

/** A tie broken by the dice again and again: past this many rounds the press stops (it never should). */
const TIE_ROUNDS_MAX = 100;

type PressSeat = SeatRef & { faces?: number[]; face?: number; weapon?: string; fixesSeq?: number };
interface Press {
  callId: string;
  clientUuid: string;
  seen: number;
  kind: CallRollKind;
  seats: PressSeat[];
  types: number;
  userId: string;
}

const refOf = (seat: CallSeat): SeatRef => ({
  matchId: seat.matchId,
  teamId: seat.teamId,
  number: seat.number,
});
const sameSeat = (row: RollRow, seat: SeatRef) =>
  row.match_id === seat.matchId && row.team_id === seat.teamId && row.number === seat.number;

/**
 * The Armoury call (rulings 1405, 1407-1411, 1420-1423): start one over the bouts ticked, press
 * the dice, correct, close. One roll per press (ruling 1409): the server picks the faces
 * (`armoury-dice.ts`), the database function decides what they give (`armoury_roll`, 0325).
 */
@Injectable()
export class ArmouryService {
  private readonly logger = new Logger(ArmouryService.name);

  constructor(private readonly supabase: SupabaseService) {}

  private get db() {
    return this.supabase.service;
  }

  view(tournamentId: string) {
    return armouryViewOf(this.db, tournamentId);
  }

  callView(tournamentId: string, callId: string) {
    return callViewRead(this.db, tournamentId, callId);
  }

  async start(tournamentId: string, matchIds: string[], replace: boolean, userId: string) {
    const { data, error } = await this.db.rpc('armoury_start_call', {
      p_tournament_id: tournamentId,
      p_match_ids: matchIds,
      p_replace: replace,
      p_by_user_id: userId,
    });
    if (error) throw armouryRefused('armoury_start_call', error);
    const callId = String(data);
    await this.audit(userId, 'tournament.armoury.call_start', tournamentId, { callId, matchIds });
    return { callId };
  }

  async close(tournamentId: string, callId: string): Promise<ArmouryCallView> {
    await callRowOf(this.db, tournamentId, callId);
    const { error } = await this.db
      .from('armoury_calls')
      .update({ closed_at: new Date().toISOString() })
      .eq('id', callId)
      .is('closed_at', null);
    if (error) throw databaseFailed('the write of armoury_calls', error);
    return this.callView(tournamentId, callId);
  }

  /** One press of the page; answers the call as it stands after it. */
  async press(
    tournamentId: string,
    callId: string,
    body: { clientUuid: string; seen: number; action: RollAction },
    userId: string,
  ): Promise<ArmouryCallView> {
    const view = await this.callView(tournamentId, callId);
    const base = { callId, clientUuid: body.clientUuid, seen: body.seen, userId };
    const press = (kind: CallRollKind, seats: PressSeat[]) =>
      this.roll({ ...base, kind, seats, types: view.stock.length });
    const { action } = body;
    switch (action.kind) {
      case 'initiative':
        if (action.seats === 'all') return this.initiativeForAll(tournamentId, view, base);
        await press(
          'initiative',
          action.seats.map((s) => ({ ...s, faces: dice() })),
        );
        break;
      case 'weapon':
        if (action.seats === 'all') await this.weaponsForAll(view, base);
        else await this.weaponOfOne(view, base, action.seats[0]!);
        break;
      case 'typed-initiative':
        await press('initiative', [{ ...action.seat, face: action.face }]);
        break;
      default: {
        const [kind, seats, audit, payload] = correctionOf(action);
        await press(kind, seats);
        await this.audit(userId, audit, tournamentId, { callId, ...payload });
      }
    }
    return this.callView(tournamentId, callId);
  }

  /**
   * "Roll for everyone", initiative: every Fighter with no roll yet, in one press; then each tied
   * group's shortest lists again, a press each, until the queue holds no tie (ruling 1407). The
   * first press is the page's (its id and step); the next ones are the server's own.
   */
  private async initiativeForAll(
    tournamentId: string,
    first: ArmouryCallView,
    base: { callId: string; clientUuid: string; seen: number; userId: string },
  ): Promise<ArmouryCallView> {
    let view = first;
    let next = { clientUuid: base.clientUuid, seen: base.seen };
    let seats = view.seats.filter((s) => s.initiative.length === 0);
    for (let round = 0; round <= TIE_ROUNDS_MAX; round += 1) {
      if (seats.length === 0) seats = nextTieRollers(view.seats);
      if (seats.length === 0) break;
      await this.roll({
        ...base,
        ...next,
        kind: 'initiative',
        seats: seats.map((s) => ({ ...refOf(s), faces: dice() })),
        types: view.stock.length,
      });
      view = await this.callView(tournamentId, base.callId);
      next = { clientUuid: randomUUID(), seen: view.seen };
      seats = [];
    }
    return view;
  }

  /**
   * "Roll for everyone", weapons: every Fighter with no weapon, in queue order, in one press. A rack
   * that empties gives the rest no row, in silence (spec call 7). Faces that gave no weapon on a
   * rack that holds one are rolled once more, then the press is a 503: roll again.
   */
  private async weaponsForAll(
    view: ArmouryCallView,
    base: { callId: string; clientUuid: string; seen: number; userId: string },
  ) {
    const waiting = queueOf(view.seats).filter((s) => s.weapon === null);
    if (waiting.length === 0) return;
    const types = this.typesOf(view);
    const press = () =>
      this.rpcRoll({
        ...base,
        kind: 'weapon',
        seats: waiting.map((s) => ({ ...refOf(s), faces: facesOf(WEAPON_FACES_PER_SEAT, types) })),
        types,
      });
    let { error } = await press();
    if (facesSpent(error)) ({ error } = await press());
    if (facesSpent(error)) {
      throw new OperationalUnavailableException({
        code: 'armoury_faces_spent',
        message: 'The dice gave no weapon: roll again.',
      });
    }
    if (error) throw armouryRefused('armoury_roll', error);
  }

  /** One Fighter's weapon roll; an empty rack, even with her own weapon back, is a 409. */
  private async weaponOfOne(
    view: ArmouryCallView,
    base: { callId: string; clientUuid: string; seen: number; userId: string },
    seat: SeatRef,
  ) {
    const types = this.typesOf(view);
    const faces = facesOf(WEAPON_FACES_PER_SEAT, types);
    const rows = await this.roll({
      ...base,
      kind: 'weapon',
      seats: [{ ...seat, faces }],
      types,
    });
    if (!rows.some((row) => sameSeat(row, seat))) {
      throw new ConflictException({
        code: 'armoury_rack_empty',
        message: 'No weapon is left on the rack.',
      });
    }
  }

  /** The stock's number of types: the weapon dice's faces. None is no Armoury (ruling 1422). */
  private typesOf(view: ArmouryCallView): number {
    if (view.stock.length > 0) return view.stock.length;
    throw new ConflictException({
      code: 'armoury_off',
      message: 'This Tournament has no Armoury.',
    });
  }

  private rpcRoll(p: Press) {
    return this.db.rpc('armoury_roll', {
      p_call_id: p.callId,
      p_client_uuid: p.clientUuid,
      p_seen: p.seen,
      p_kind: p.kind,
      p_seats: p.seats,
      p_types: p.types,
      p_by_user_id: p.userId,
    });
  }

  private async roll(p: Press): Promise<RollRow[]> {
    const { data, error } = await this.rpcRoll(p);
    if (error) throw armouryRefused('armoury_roll', error);
    return (data ?? []) as RollRow[];
  }

  /** The audit line of a start or a correction: best effort, a failure logged, never thrown. */
  private async audit(
    userId: string,
    action: string,
    tournamentId: string,
    payload: Record<string, unknown>,
  ) {
    try {
      const { error } = await insertAuditLog(this.db, {
        actorUserId: userId,
        action,
        entityType: 'tournament',
        entityId: tournamentId,
        payload,
      });
      if (error) this.logger.warn(`The audit line ${action} of ${tournamentId} was not written`);
    } catch {
      this.logger.warn(`The audit line ${action} of ${tournamentId} was not written (it threw)`);
    }
  }
}

/** One initiative face (20 faces, ruling 1407). */
const dice = () => facesOf(1, INITIATIVE_FACES);

type Correction = Extract<RollAction, { kind: 'fix-initiative' | 'set' | 'exchange' }>;

/**
 * A correction (spec call 5, ruling 1423): the press it makes and its audit line, in the repo's
 * `tournament.<area>.<verb>` form.
 */
function correctionOf(
  action: Correction,
): [CallRollKind, PressSeat[], string, Record<string, unknown>] {
  switch (action.kind) {
    case 'fix-initiative':
      return [
        'initiative_fix',
        [{ ...action.seat, face: action.face, fixesSeq: action.seq }],
        'tournament.armoury.initiative_fix',
        { ...action.seat, fixesSeq: action.seq, face: action.face },
      ];
    case 'set':
      return [
        'set',
        [{ ...action.seat, weapon: action.weapon }],
        'tournament.armoury.weapon_set',
        { ...action.seat, weapon: action.weapon },
      ];
    case 'exchange':
      return [
        'exchange',
        [...action.seats],
        'tournament.armoury.weapon_exchange',
        { seats: action.seats },
      ];
  }
}
