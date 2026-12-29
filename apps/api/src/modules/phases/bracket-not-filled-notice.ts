/**
 * The notice of a bracket that could not fill itself (operator ruling 1176).
 *
 * The last Pool or Swiss bout of a Tournament fills its bracket by itself
 * (`MatchCompletionService.maybePopulateBracket`). When that fails, nothing retries it, and only a
 * click on "Auto-populate bracket" finishes it. So the Event's organisers are told.
 *
 * Who is told: the members of the Event's club who may press that button, admins and owners
 * (`populateBracket` asks `admin` of a person). The same audience as the safety-flag alert to a
 * club (`fightbook/spar-flag-notice.ts`). It goes like any notice: a push to a phone that is set
 * up, else an email. Like that alert, it passes the main switch (ruling 1177, `PASSES_MAIN_SWITCH`):
 * an organiser who turned every notice off still gets it, by email. It names the Tournament, never
 * an id. Its link opens the bracket page.
 *
 * Never throws (`tellTournamentAdmins`): it runs in the catch of a bout's completion, which a scoring
 * pad waits on.
 */
import { bracketNotFilled } from '../notifications/notice-texts/notice-texts';
import {
  tellTournamentAdmins,
  type TournamentNoticeDeps,
} from '../notifications/tournament-notice';

export const tellBracketNotFilled = (
  d: TournamentNoticeDeps,
  tournamentId: string,
): Promise<void> =>
  tellTournamentAdmins(d, tournamentId, {
    kind: 'bracket_not_filled',
    name: 'The bracket notice',
    page: 'bracket',
    text: bracketNotFilled,
  });
