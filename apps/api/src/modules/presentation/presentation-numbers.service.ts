import { Injectable } from '@nestjs/common';
import type { HeadToHead } from '@myclash/types/head-to-head';
import { medalCountOf } from '@myclash/types/medal-count';
import { databaseFailed, reportDatabaseFault } from '../../common/database-failed';
import { logReason } from '../../common/log-reason';
import { FightersService } from '../fighters/fighters.service';
import { HeadToHeadService } from '../fighters/head-to-head.service';
import { eventHemaRatingsId } from '../hema-ratings/event-hema-ratings-id';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import { SupabaseService } from '../supabase/supabase.service';
import {
  type PlacesOf,
  type TournamentPlacements,
  TournamentPlacementService,
} from '../tournament-placement/tournament-placement.service';
import { KeptAnswers } from './kept-answers';
import {
  boutsWonIn,
  medalsOf,
  metOf,
  metOfTeams,
  numbersThatExist,
  type TournamentBout,
  winRateOf,
} from './presentation-content';
import { openProfileIds, type PresentedProfile, type TextHolder } from './presentation-text-source';

/** The Event's Person of one side, as the bout's read embeds it. */
export type PersonRow = TextHolder & {
  given_name: string | null;
  family_name: string | null;
  hema_ratings_id: string | null;
  clubs: { name: string; logo_url: string | null } | null;
  global_persons:
    (PresentedProfile & { photo_url: string | null; hema_ratings_id: string | null }) | null;
};

/** One side: a Fighter's Registration. */
export interface Side {
  id: string;
  persons: PersonRow;
}

/** What the numbers are of. Every id is the database's: the keys are made of them (`KeptAnswers`). */
export interface BoutToSay {
  id: string;
  weapon: string | null;
  red: Side;
  blue: Side;
}

export interface PresentedNumbers {
  /** The profiles the public can open, of the two: the text asks it too. */
  open: ReadonlySet<string>;
  red: ReturnType<typeof numbersThatExist>;
  blue: ReturnType<typeof numbersThatExist>;
  met: ReturnType<typeof metOf>;
}

/** The ranking without its ordered list: the places are looked up by side. */
type Ranking = Pick<TournamentPlacements, 'byEntrantId' | 'decided'>;

/** The two columns that hold a side of a bout, for a Fighter's Registration and for a team. */
const SIDE_COLUMNS = {
  registration: ['red_registration_id', 'blue_registration_id'],
  team: ['red_team_id', 'blue_team_id'],
};

const A_FILL_MS = 15_000;
const LONG_MS = 10 * 60_000;
/**
 * Two long careers name about a hundred Tournaments, so the finals of one day fit. A ranking holds one
 * small line for each entrant: 500 of them are a few megabytes.
 */
const MOST = 500;

/**
 * The numbers of the two sides of a presented bout (ruling 1826), and what is kept of them. They are many
 * reads behind a route with no login, beside the live scoring: ranking one Tournament is some 50 reads,
 * and a career ranks each Tournament of a Fighter, one after the other.
 *
 * WHAT IS KEPT, in the memory of this process:
 *
 * - Each part of an answer, for 15 SECONDS: every TV of a hall asks at the same moment. By what it is
 *   about (the two entries, the profile, the number and the weapon), so a corrected side or another
 *   profile is another key. Each part apart: one that keeps failing does not make the others be read
 *   again. "Can the public open this profile" is such a part, and is in nothing that is kept for longer.
 * - The final ranking of a DECIDED Tournament, for 10 MINUTES, by the Tournament: it is nearly all the
 *   cost, two finalists have often fought in the same ones, and it moves only when an old result is
 *   corrected. One that is not decided is asked again, so a new medal shows. Only the big screen reads
 *   this copy: the profile, the Leagues and the statistics ask the ranking itself.
 * - The HEMA Ratings rank, for 10 MINUTES, by the number and the weapon: to find it loads everybody on HEMA
 *   Ratings, and that list is new once a night.
 *
 * A part that cannot be read is left out as a number that does not exist (ruling 1833), reported, and not
 * kept. The rest is said.
 */
@Injectable()
export class PresentationNumbersService {
  private readonly parts = new KeptAnswers<unknown>(A_FILL_MS, MOST);
  private readonly rankings = new KeptAnswers<Ranking>(LONG_MS, MOST);
  private readonly ranks = new KeptAnswers<number | null>(LONG_MS, MOST);

  // Value imports, not `import type`: Nest needs the runtime classes for DI metadata.
  constructor(
    private readonly supabase: SupabaseService,
    private readonly fighters: FightersService,
    private readonly headToHead: HeadToHeadService,
    private readonly ratings: HemaRatingsService,
    private readonly placements: TournamentPlacementService,
  ) {}

  /**
   * RACE: a side corrected while this runs. `HeadToHeadService` reads the bout's sides itself, so its
   * count may be of the new pair, under the old pair's key. The TV asks again when a side changes, and
   * finds the new key.
   */
  async ofBout({ id, weapon, red, blue }: BoutToSay): Promise<PresentedNumbers> {
    const entries = [red.id, blue.id];
    const profiles = [red.persons.global_persons, blue.persons.global_persons];
    const profileIds = profiles.map((profile) => profile?.id);
    const opened = await this.part('the profiles the public can open', profileIds, () =>
      openProfileIds(this.supabase, profiles),
    );
    // Not known to be open: then nothing of a profile is said.
    const open = opened ?? new Set<string>();
    const [bouts, met, ranks, redProfile, blueProfile] = await Promise.all([
      this.part('the bouts of the two in this Tournament', entries, () =>
        this.boutsOf(entries, 'registration'),
      ),
      this.part<HeadToHead>('the past meetings', [id, ...entries, ...profileIds], () =>
        this.headToHead.ofBout(id),
      ),
      this.ranksOf([red, blue], open, weapon),
      this.profileNumbers(openProfileOf(red.persons, open)),
      this.profileNumbers(openProfileOf(blue.persons, open)),
    ]);
    const numbersOf = (side: Side, ofItsProfile: typeof redProfile) =>
      numbersThatExist({
        boutsWon: boutsWonIn(bouts ?? [], side.id),
        hemaRank: ranks?.get(ratingsNumberOf(side.persons, open) ?? ''),
        ...ofItsProfile,
      });
    return {
      open,
      red: numbersOf(red, redProfile),
      blue: numbersOf(blue, blueProfile),
      met: metOf(met),
    };
  }

  /**
   * Two teams have the bouts won and their meetings, both of this Tournament alone (ruling 1838): one
   * read says them all. No rank, no medals and no win rate.
   */
  async ofTeams(redId: string, blueId: string) {
    const teams = [redId, blueId];
    const bouts =
      (await this.part('the bouts of the two teams', teams, () => this.boutsOf(teams, 'team'))) ??
      [];
    const numbersOf = (teamId: string) => {
      const boutsWon = boutsWonIn(bouts, teamId);
      return boutsWon ? { boutsWon } : {};
    };
    return {
      red: numbersOf(redId),
      blue: numbersOf(blueId),
      met: metOfTeams(bouts, redId, blueId),
    };
  }

  /** One part of an answer: undefined when it could not be read. `about` makes its key. */
  private part<T>(
    what: string,
    about: ReadonlyArray<string | undefined>,
    read: () => Promise<T>,
    isWhole: (answer: T) => boolean = () => true,
  ): Promise<T | undefined> {
    const readOrReport = async () => {
      try {
        return await read();
      } catch (error) {
        reportPart(what, error);
        return undefined;
      }
    };
    return this.parts.ask(
      JSON.stringify([what, ...about]),
      readOrReport,
      (answer) => answer !== undefined && isWhole(answer as T),
    ) as Promise<T | undefined>;
  }

  /** The bouts of the two sides: a Registration is an entry in one Tournament, and so is a team. */
  private async boutsOf(sides: string[], kind: keyof typeof SIDE_COLUMNS) {
    const list = `in.(${sides.join(',')})`;
    const { data, error } = await this.supabase.service
      .from('matches')
      .select(
        'status, started_at, end_reason, red_registration_id, blue_registration_id, red_team_id, blue_team_id, winner_registration_id, winner_team_id',
      )
      .or(SIDE_COLUMNS[kind].map((column) => `${column}.${list}`).join());
    if (error) throw databaseFailed('the read of matches', error);
    return (data ?? []) as TournamentBout[];
  }

  /** By number only: a name can be somebody else's. One look at the ratings serves both numbers. */
  private async ranksOf(sides: Side[], open: ReadonlySet<string>, weapon: string | null) {
    const numbers = sides.flatMap(({ persons }) => ratingsNumberOf(persons, open) ?? []);
    if (!weapon || numbers.length === 0) return undefined;
    return this.part('the HEMA Ratings ranks', [weapon, ...numbers], async () => {
      let look: ReturnType<HemaRatingsService['resolveWeaponRatings']> | undefined;
      const rankOf = async (number: string) => {
        look ??= this.ratings.resolveWeaponRatings(numbers, [], [weapon]);
        return (await look).get(weapon)?.byId.get(number)?.rank ?? null;
      };
      const ranks = await Promise.all(
        numbers.map((number) =>
          this.ranks.ask(JSON.stringify([number, weapon]), () => rankOf(number)),
        ),
      );
      return new Map(numbers.map((number, index) => [number, ranks[index]!] as const));
    });
  }

  /** The win rate and the medals, of a profile the public can open. */
  private async profileNumbers(profileId: string | null) {
    if (!profileId) return { medals: undefined, winRate: undefined };
    const [career, written] = await Promise.all([
      this.careerOf(profileId),
      this.part('the medals', [profileId], () => this.fighters.manualMedalsOf(profileId)),
    ]);
    return {
      winRate: career?.winRate,
      // One half alone would be a wrong count.
      medals: career?.places && written && medalsOf(medalCountOf(career.places, written)),
    };
  }

  /**
   * The career as the profile reads it, but for the rankings. A career takes a ranking that fails for a
   * Tournament with no place, which here would be a medal less: it is noted, and no place is counted.
   */
  private careerOf(profileId: string) {
    const read = async () => {
      let ranked = true;
      const placesOf: PlacesOf = async (tournamentId) => {
        try {
          return await this.rankingOf(tournamentId);
        } catch (error) {
          if (ranked) reportPart('the ranking of a Tournament', error);
          ranked = false;
          throw error;
        }
      };
      const career = await this.fighters.getCareerForFighter(profileId, {}, { placesOf });
      return {
        winRate: winRateOf(career.stats.overall),
        places: ranked ? career.tournamentPlacements.map(({ place }) => ({ place })) : undefined,
      };
    };
    return this.part('the career', [profileId], read, (career) => career.places !== undefined);
  }

  private rankingOf(tournamentId: string): Promise<Ranking> {
    const read = async () => {
      const { decided, byEntrantId } = await this.placements.getTournamentPlacements(tournamentId);
      return { decided, byEntrantId };
    };
    return this.rankings.ask(tournamentId, read, (ranking) => ranking.decided);
  }
}

/** A part that could not be read: in our own words, never the database's. */
export const reportPart = (what: string, error: unknown) =>
  reportDatabaseFault(`${what} (${logReason(error)})`, {}, 'matches/presentation');

const openProfileOf = ({ global_persons: profile }: PersonRow, open: ReadonlySet<string>) =>
  profile && open.has(profile.id) ? profile.id : null;

/** The HEMA Ratings number the Event uses for this Fighter, when the public can open the profile. */
const ratingsNumberOf = (person: PersonRow, open: ReadonlySet<string>) =>
  openProfileOf(person, open) && eventHemaRatingsId(person);
