import { Injectable } from '@nestjs/common';
import {
  shownPresentationText,
  type Presentation,
  type PresentedFighter,
} from '@myclash/types/presentation';
import { databaseFailed } from '../../common/database-failed';
import { matchNotFound } from '../matches/pad-refusals';
import { SupabaseService } from '../supabase/supabase.service';
import { presentableBoutOf, presentableInputOf } from './presentable-bout';
import {
  type PersonRow,
  PresentationNumbersService,
  type Side,
} from './presentation-numbers.service';
import { textSourceOf } from './presentation-text-source';

/** The Fighter of one side: what the screen says, and what its numbers are looked up by. */
const sideEmbed = (side: 'red' | 'blue') =>
  `${side}:registrations!matches_${side}_registration_id_fkey(id,persons(given_name,family_name,hema_ratings_id,presentation_text,presentation_text_hidden,clubs(name,logo_url),global_persons(id,photo_url,hema_ratings_id,presentation_text,deleted_at,merged_into_id,account_deleted_at)))`;

export const PRESENTATION_SELECT =
  'id,status,locked_at,red_registration_id,blue_registration_id,red_team_id,blue_team_id,phases!inner(type,config_json,tournaments!inner(weapon,presentation_from)),bracket_slots(round,position),' +
  `${sideEmbed('red')},${sideEmbed('blue')}`;

type BoutRow = Record<string, unknown> & {
  id: string;
  status: string;
  /** Null on a team side. */
  red: Side | null;
  blue: Side | null;
  phases: { tournaments: { weapon: string | null } };
};

/**
 * What the big screen says of the two sides of a presented bout (ruling 1826). Who may read the bout is
 * the door's question.
 *
 * The bout is read each time: its two sides, their names, and the text, whose last change must show. The
 * numbers are many reads, and are kept for a time: `PresentationNumbersService`.
 */
@Injectable()
export class PresentationContentService {
  // Value imports, not `import type`: Nest needs the runtime classes for DI metadata.
  constructor(
    private readonly supabase: SupabaseService,
    private readonly numbers: PresentationNumbersService,
  ) {}

  async ofBout(matchId: string): Promise<Presentation> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select(PRESENTATION_SELECT)
      .eq('id', matchId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of matches', error);
    if (!data) throw matchNotFound();
    const bout = data as unknown as BoutRow;
    const { id, red, blue, phases } = bout;
    // A bout that does not wait for its start has no step (ruling 1829), so nobody draws this answer. Every
    // final ever fought has a public address, and must not start the reads below.
    if (bout.status !== 'scheduled') return { shown: false };
    if (!presentableBoutOf(presentableInputOf(bout)).presentable) return { shown: false };
    // Two teams (ruling 1827): their answer is a slice of its own.
    if (!red || !blue) return { shown: false };

    // The row's id, not the one asked for: a uuid can be typed in any mix of cases, and each would be a key,
    // and a set of reads, of its own.
    const { weapon } = phases.tournaments;
    const numbers = await this.numbers.ofBout({ id, weapon, red, blue });
    return {
      shown: true,
      red: { ...fighterOf(red.persons, numbers.open), ...numbers.red },
      blue: { ...fighterOf(blue.persons, numbers.open), ...numbers.blue },
      met: numbers.met,
    };
  }
}

/** Name, school, photo as the scoreboard has them, and the text. Field by field: no id gets through. */
function fighterOf(person: PersonRow, open: ReadonlySet<string>): PresentedFighter {
  const { clubs: club, global_persons: profile } = person;
  return {
    kind: 'fighter',
    givenName: person.given_name ?? '',
    familyName: person.family_name ?? '',
    photoUrl: profile?.photo_url ?? null,
    club: club && { name: club.name, logoUrl: club.logo_url },
    text: shownPresentationText(textSourceOf(person, open)),
  };
}
