import { ConflictException, Injectable } from '@nestjs/common';
import { canBePresented, type PresentationStep } from '@myclash/types/presentation';
import { databaseFailed } from '../../common/database-failed';
import { matchNotFound } from '../matches/pad-refusals';
import { SupabaseService } from '../supabase/supabase.service';
import { presentableInputOf } from './presentable-bout';

/** The codes of the refusals below, each a 409. The pad says them in the reader's language. */
export const PRESENTATION_SIDE_MISSING = 'presentation_side_missing';
export const PRESENTATION_NOT_OFFERED = 'presentation_not_offered';
export const PRESENTATION_NOT_WAITING = 'presentation_not_waiting';

/**
 * The table referee's press: the step of a bout's presentation on the big screen (rulings 1822, 1828).
 *
 * The press names the step it wants, so a press sent twice changes nothing. `set_presentation_step`
 * (0358) owns the rest in one write: the bout still waits for its start, it is not locked, and the
 * other presentation of its piste ends. Its `false` is the answer to a press that lost against a Start.
 *
 * Two things are asked here, before it: both sides are known, and the Tournament's setting holds this
 * bout. THE RACE, accepted: either may change between this read and the write. The step is then on the
 * row, and no TV draws it: `displayPresentationOf` asks both again at each read.
 */
@Injectable()
export class PresentationStepService {
  constructor(private readonly supabase: SupabaseService) {}

  /** `null` is "Stop": taken whatever the setting and the sides are now, or nobody could end it. */
  async press(
    matchId: string,
    step: PresentationStep | null,
  ): Promise<{ presentationStep: PresentationStep | null }> {
    if (step !== null) await this.assertOffered(matchId);
    const { data, error } = await this.supabase.service.rpc('set_presentation_step', {
      p_match: matchId,
      p_step: step,
    });
    if (error) throw databaseFailed('the press of the presentation', error);
    if (data !== true) {
      throw new ConflictException({
        message: 'This bout has started, or it is locked. Its presentation is over.',
        code: PRESENTATION_NOT_WAITING,
      });
    }
    return { presentationStep: step };
  }

  private async assertOffered(matchId: string): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select(
        'red_registration_id,blue_registration_id,red_team_id,blue_team_id,phases!inner(type,config_json,tournaments!inner(presentation_from)),bracket_slots(round,position)',
      )
      .eq('id', matchId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of matches', error);
    if (!data) throw matchNotFound();
    const { from, place, sides } = presentableInputOf(data as unknown as Record<string, unknown>);
    if (!sides) {
      throw new ConflictException({
        message: 'This bout is waiting for a Fighter. It is presented once both sides are known.',
        code: PRESENTATION_SIDE_MISSING,
      });
    }
    if (!canBePresented(from, place)) {
      throw new ConflictException({
        message: 'The Tournament does not present this bout.',
        code: PRESENTATION_NOT_OFFERED,
      });
    }
  }
}
