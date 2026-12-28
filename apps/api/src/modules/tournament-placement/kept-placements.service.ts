import { Injectable } from '@nestjs/common';
import { KeptAnswers } from '../../common/kept-answers';
import {
  type TournamentPlacements,
  TournamentPlacementService,
} from './tournament-placement.service';

/** The ranking without its ordered list: the places are looked up by side. */
export type KeptPlacements = Pick<TournamentPlacements, 'byEntrantId' | 'decided'>;

const TEN_MINUTES = 10 * 60_000;
/**
 * Two long careers name about a hundred Tournaments, so the finals of one day fit. A ranking holds one
 * small line for each entrant: 500 of them are a few megabytes.
 */
const MOST = 500;

/**
 * The final ranking of a Tournament, kept ten minutes in the memory of this process (ruling 1921): ranking
 * one is some 50 reads, it moves only when an old result is corrected, and many ask at once (the big screen
 * of every hall, everybody's recap on Monday at 09:00). Only those two read this copy: the profile, the
 * Leagues and the statistics ask the ranking itself. One that fails is thrown, and not kept.
 */
@Injectable()
export class KeptPlacementsService {
  private readonly kept = new KeptAnswers<KeptPlacements>(TEN_MINUTES, MOST);

  // A value import, not `import type`: Nest needs the runtime class for DI metadata.
  constructor(private readonly placements: TournamentPlacementService) {}

  /**
   * `over`: the Tournament or its Event is completed, so a ranking that is not decided will not be, and is kept
   * too. It is in the key: who says `false` waits for the medals, and never reads an undecided ranking that
   * somebody else had kept.
   */
  of(tournamentId: string, over: boolean): Promise<KeptPlacements> {
    const read = async () => {
      const { decided, byEntrantId } = await this.placements.getTournamentPlacements(tournamentId);
      return { decided, byEntrantId };
    };
    return this.kept.ask(
      JSON.stringify([tournamentId, over]),
      read,
      ({ decided }) => over || decided,
    );
  }
}
