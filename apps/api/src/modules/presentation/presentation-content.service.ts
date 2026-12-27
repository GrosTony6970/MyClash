import { Injectable } from '@nestjs/common';
import type { HeadToHead } from '@myclash/types/head-to-head';
import { medalCountOf } from '@myclash/types/medal-count';
import {
  shownPresentationText,
  type Presentation,
  type PresentedFighter,
} from '@myclash/types/presentation';
import { databaseFailed, reportDatabaseFault } from '../../common/database-failed';
import { logReason } from '../../common/log-reason';
import { FightersService } from '../fighters/fighters.service';
import { HeadToHeadService } from '../fighters/head-to-head.service';
import { eventHemaRatingsId } from '../hema-ratings/event-hema-ratings-id';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import { matchNotFound } from '../matches/pad-refusals';
import { SupabaseService } from '../supabase/supabase.service';
import { presentableBoutOf, presentableInputOf } from './presentable-bout';
import {
  boutsWonIn,
  medalsOf,
  metOf,
  numbersThatExist,
  type TournamentBout,
  winRateOf,
} from './presentation-content';
import {
  openProfileIds,
  type PresentedProfile,
  type TextHolder,
  textSourceOf,
} from './presentation-text-source';

/** The Fighter of one side: what the screen says, and what its numbers are looked up by. */
const sideEmbed = (side: 'red' | 'blue') =>
  `${side}:registrations!matches_${side}_registration_id_fkey(id,persons(given_name,family_name,hema_ratings_id,presentation_text,presentation_text_hidden,clubs(name,logo_url),global_persons(id,photo_url,hema_ratings_id,presentation_text,deleted_at,merged_into_id,account_deleted_at)))`;

export const PRESENTATION_SELECT =
  'id,status,locked_at,red_registration_id,blue_registration_id,red_team_id,blue_team_id,phases!inner(type,config_json,tournaments!inner(weapon,presentation_from)),bracket_slots(round,position),' +
  `${sideEmbed('red')},${sideEmbed('blue')}`;

type PersonRow = TextHolder & {
  given_name: string | null;
  family_name: string | null;
  hema_ratings_id: string | null;
  clubs: { name: string; logo_url: string | null } | null;
  global_persons:
    (PresentedProfile & { photo_url: string | null; hema_ratings_id: string | null }) | null;
};

/** One side: a Fighter's Registration. */
interface Side {
  id: string;
  persons: PersonRow;
}

type BoutRow = Record<string, unknown> & {
  id: string;
  status: string;
  /** Null on a team side. */
  red: Side | null;
  blue: Side | null;
  phases: { tournaments: { weapon: string | null } };
};

interface PresentedNumbers {
  /** The profiles the public can open, of the two: the text asks it too. */
  open: ReadonlySet<string>;
  red: ReturnType<typeof numbersThatExist>;
  blue: ReturnType<typeof numbersThatExist>;
  met: ReturnType<typeof metOf>;
  /** False when a part could not be read. */
  whole: boolean;
}

/** How long the numbers of a presented bout answer all who ask. */
const KEPT_MS = 15_000;

/**
 * The parts an answer can do without: a number that cannot be read is left out as one that does not
 * exist (ruling 1833), and the rest is said. The failure is logged and reported, never thrown.
 */
class OptionalParts {
  whole = true;

  async read<T>(what: string, read: () => Promise<T>): Promise<T | undefined> {
    try {
      return await read();
    } catch (error) {
      this.whole = false;
      reportDatabaseFault(`${what} (${logReason(error)})`, {}, 'matches/presentation');
      return undefined;
    }
  }
}

/**
 * What the big screen says of the two sides of a presented bout (ruling 1826). Who may read the bout is
 * the door's question.
 *
 * The bout is read each time: its two sides, their names, and the text, whose last change must show. The
 * numbers are many reads (a career ranks each Tournament the Fighter was in, some 50 reads each) behind
 * a route with no login: one set of them answers all who ask, while it is read and for 15 s after.
 */
@Injectable()
export class PresentationContentService {
  // Value imports, not `import type`: Nest needs the runtime classes for DI metadata.
  constructor(
    private readonly supabase: SupabaseService,
    private readonly fighters: FightersService,
    private readonly headToHead: HeadToHeadService,
    private readonly ratings: HemaRatingsService,
  ) {}

  /**
   * The numbers being read or kept, by the bout, its two sides, their profiles and the weapon: when one of
   * them is corrected it is another key, so a new name never stands over the old numbers. Not by
   * `updated_at`, which every press moves. The bout's id is the database's, never the one in the address:
   * a uuid can be typed in any mix of cases, and each would be a key, and a set of reads, of its own.
   */
  private readonly kept = new Map<string, Promise<PresentedNumbers>>();

  async ofBout(matchId: string): Promise<Presentation> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select(PRESENTATION_SELECT)
      .eq('id', matchId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of matches', error);
    if (!data) throw matchNotFound();
    const bout = data as unknown as BoutRow;
    const { red, blue, phases } = bout;
    // A bout that does not wait for its start has no step (ruling 1829), so nobody draws this answer. Every
    // final ever fought has a public address, and must not start the reads below.
    if (bout.status !== 'scheduled') return { shown: false };
    if (!presentableBoutOf(presentableInputOf(bout)).presentable) return { shown: false };
    // Two teams (ruling 1827): their answer is a slice of its own.
    if (!red || !blue) return { shown: false };

    const numbers = await this.numbersOf(bout.id, phases.tournaments.weapon, red, blue);
    return {
      shown: true,
      red: { ...fighterOf(red.persons, numbers.open), ...numbers.red },
      blue: { ...fighterOf(blue.persons, numbers.open), ...numbers.blue },
      met: numbers.met,
    };
  }

  private numbersOf(
    matchId: string,
    weapon: string | null,
    red: Side,
    blue: Side,
  ): Promise<PresentedNumbers> {
    const people = [red, blue].map((side) => `${side.id} ${side.persons.global_persons?.id}`);
    const key = [matchId, ...people, weapon].join(' ');
    const running = this.kept.get(key);
    if (running) return running;

    const reading = this.readNumbers(matchId, weapon, red, blue);
    this.kept.set(key, reading);
    const forget = () => this.kept.delete(key);
    // An answer with a part missing is not kept: the next who asks reads again.
    void reading.then(
      ({ whole }) => (whole ? setTimeout(forget, KEPT_MS).unref() : forget()),
      forget,
    );
    return reading;
  }

  /**
   * RACE: a side corrected while this runs. `HeadToHeadService` reads the bout's sides itself, so its
   * count may be of the new pair, under the old pair's key. The TV asks again when a side changes, and
   * finds the new key.
   */
  private async readNumbers(
    matchId: string,
    weapon: string | null,
    red: Side,
    blue: Side,
  ): Promise<PresentedNumbers> {
    const parts = new OptionalParts();
    const opened = parts
      .read('the profiles the public can open', () =>
        openProfileIds(this.supabase, [red.persons.global_persons, blue.persons.global_persons]),
      )
      // Not known to be open: then nothing of a profile is said.
      .then((ids) => ids ?? new Set<string>());
    const ofProfile = ({ persons }: Side) =>
      opened.then((open) => this.profileNumbers(parts, openProfileOf(persons, open)));
    const [open, bouts, met, ranks, redNumbers, blueNumbers] = await Promise.all([
      opened,
      parts.read('the bouts of the two in this Tournament', () => this.boutsOf([red, blue])),
      parts.read<HeadToHead>('the past meetings', () => this.headToHead.ofBout(matchId)),
      opened.then((open) =>
        parts.read('the HEMA Ratings ranks', () => this.ranksOf([red, blue], open, weapon)),
      ),
      ofProfile(red),
      ofProfile(blue),
    ]);
    const numbersOf = (side: Side, ofItsProfile: typeof redNumbers) =>
      numbersThatExist({
        boutsWon: boutsWonIn(bouts ?? [], side.id),
        hemaRank: ranks?.get(ratingsNumberOf(side.persons, open) ?? ''),
        ...ofItsProfile,
      });
    return {
      open,
      red: numbersOf(red, redNumbers),
      blue: numbersOf(blue, blueNumbers),
      met: metOf(met),
      whole: parts.whole,
    };
  }

  /** The bouts of the two sides: a Registration is an entry in one Tournament. */
  private async boutsOf(sides: Side[]): Promise<TournamentBout[]> {
    const ids = sides.map((side) => side.id).join(',');
    const { data, error } = await this.supabase.service
      .from('matches')
      .select(
        'status, started_at, end_reason, red_registration_id, blue_registration_id, red_team_id, blue_team_id, winner_registration_id, winner_team_id',
      )
      .or(`red_registration_id.in.(${ids}),blue_registration_id.in.(${ids})`);
    if (error) throw databaseFailed('the read of matches', error);
    return (data ?? []) as TournamentBout[];
  }

  /** By number only: a name can be somebody else's. */
  private async ranksOf(sides: Side[], open: ReadonlySet<string>, weapon: string | null) {
    const numbers = sides.flatMap(({ persons }) => ratingsNumberOf(persons, open) ?? []);
    if (!weapon || numbers.length === 0) return new Map<string, number | null>();
    const rated = await this.ratings.resolveWeaponRatings(numbers, [], [weapon]);
    return new Map(
      [...(rated.get(weapon)?.byId ?? [])].map(([number, { rank }]) => [number, rank] as const),
    );
  }

  /** The career and the medals, of a profile the public can open. */
  private async profileNumbers(parts: OptionalParts, profileId: string | null) {
    if (!profileId) return { medals: undefined, winRate: undefined };
    const [career, manual] = await Promise.all([
      parts.read('the career', () => this.fighters.getCareerForFighter(profileId)),
      parts.read('the medals', () => this.fighters.manualMedalsOf(profileId)),
    ]);
    return {
      winRate: career && winRateOf(career.stats.overall),
      // One half alone would be a wrong count.
      medals: career && manual && medalsOf(medalCountOf(career.tournamentPlacements, manual)),
    };
  }
}

const openProfileOf = ({ global_persons: profile }: PersonRow, open: ReadonlySet<string>) =>
  profile && open.has(profile.id) ? profile.id : null;

/** The HEMA Ratings number the Event uses for this Fighter, when the public can open the profile. */
const ratingsNumberOf = (person: PersonRow, open: ReadonlySet<string>) =>
  openProfileOf(person, open) && eventHemaRatingsId(person);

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
