import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { asEventKind, countsTowardStats } from '@myclash/types';
import {
  HEMA_RATINGS_ID_MISSING_CODE,
  HEMA_RATINGS_NO_PAGE_CODE,
  HEMA_RATINGS_OFF_CODE,
  HEMA_RATINGS_UNREADABLE_CODE,
  type MedalProposal,
} from '@myclash/types/medal-proposals';
import { isPublicTournamentEmbed } from '../../common/auth/competition-visibility';
import { databaseFailed } from '../../common/database-failed';
import { isFlagEnabledDirect } from '../../common/feature-flag-direct';
import { fold } from '../../common/fold';
import { logReason } from '../../common/log-reason';
import { OperationalUnavailableException } from '../../common/operational-exception';
import {
  parseHemaRatingsResults,
  resultsOnPage,
  type ResultEntry,
  type SectionCount,
} from '../hema-ratings/hema-ratings-results';
import {
  fetchHemaRatingsDetailHtml,
  HemaRatingsNoPageError,
} from '../hema-ratings/hema-ratings.service';
import { proposeMedal } from '../hema-ratings/medal-stage';
import { readWeaponNames, weaponOfDivision, type WeaponNames } from '../hema-ratings/weapon-names';
import { storedHemaRatingsId } from '../identity/hema-ratings-number';
import { SupabaseService } from '../supabase/supabase.service';
import { latestProfileYear, PROFILE_YEAR_MIN } from './dto/fighters.dto';

/** The longest competition name a medal holds (`fighterMedalInputSchema`). */
const COMPETITION_MAX = 200;

/** The first characters of a name, never half of one: the database refuses half an emoji. */
const cutName = (name: string) => name.slice(0, COMPETITION_MAX).replace(/[\uD800-\uDBFF]$/, '');

/**
 * An event's name and year as one text to compare: case, accents and punctuation left out, and a
 * year that ends the name too, because one site writes "Open de Test 2025" and the other does not.
 */
const eventKey = (name: string, year: number | string) => {
  const words = fold(name).replace(/[^\p{L}\p{N}]+/gu, ' ');
  return `${words.trim().replace(/ \d{4}$/, '')}|${year}`;
};

interface OwnEntry {
  tournaments: {
    status: string;
    events: { name: string; start_date: string | null; status: string; event_kind: string } | null;
  } | null;
}

/**
 * Reads the medals a Fighter's own HEMA Ratings page shows, when they ask. It offers and stores
 * nothing: the Fighter picks, and their profile's save writes. No log line and no refusal here holds
 * a name, an event or a number of theirs.
 */
@Injectable()
export class MedalProposalsService {
  private readonly logger = new Logger(MedalProposalsService.name);

  constructor(private readonly supabase: SupabaseService) {}

  async forUser(userId: string): Promise<{ proposals: MedalProposal[] }> {
    const profile = await this.readProfile(userId);
    if (await isFlagEnabledDirect(this.supabase, 'disable_hema_sync')) {
      throw new OperationalUnavailableException({
        code: HEMA_RATINGS_OFF_CODE,
        message: 'HEMA Ratings is switched off for now.',
      });
    }
    // Before the download: a failed read asks nothing of the other site.
    const [weapons, ownEvents] = await Promise.all([
      readWeaponNames(this.supabase.service),
      this.readOwnEvents(profile.id),
    ]);
    const html = await this.download(profile.hemaRatingsId);
    const results = resultsOnPage(html);
    if (results === 'none') return { proposals: [] };
    const { entries, counts } = parseHemaRatingsResults(html);
    if (results !== 'listed' || !hasBouts(counts)) {
      // "No medal found" would be a lie: we do not know this page.
      this.logger.warn('a HEMA Ratings page is not one we can read: no medal was looked for');
      throw new OperationalUnavailableException({
        code: HEMA_RATINGS_UNREADABLE_CODE,
        message: 'MyClash could not read the HEMA Ratings page.',
      });
    }
    const complete = this.checkCounts(counts);

    const proposals = entries
      .flatMap((entry) => proposalOf(entry, { weapons, ownEvents, complete }) ?? [])
      .sort((a, b) => b.year - a.year || a.competition.localeCompare(b.competition));
    return { proposals };
  }

  private async readProfile(userId: string): Promise<{ id: string; hemaRatingsId: string }> {
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('id, hema_ratings_id')
      .eq('claimed_by_user_id', userId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of global_persons', error);
    if (!data) throw new NotFoundException('No claimed Fighter profile linked to this account');

    const row = data as { id: string; hema_ratings_id: string | null };
    const hemaRatingsId = storedHemaRatingsId(row.hema_ratings_id);
    // It goes into the address of the download: digits, or nothing is asked.
    if (!hemaRatingsId || !/^\d+$/.test(hemaRatingsId)) {
      throw new ConflictException({
        code: HEMA_RATINGS_ID_MISSING_CODE,
        message: 'Your profile holds no HEMA Ratings number. Add it first, digits only.',
      });
    }
    return { id: row.id, hemaRatingsId };
  }

  /** The Events whose results count on the Fighter's profile, as `eventKey` writes them. */
  private async readOwnEvents(personId: string): Promise<Set<string>> {
    const { data, error } = await this.supabase.service
      .from('registrations')
      .select(
        'persons!inner(global_person_id), tournaments(status, events(name, start_date, status, event_kind))',
      )
      .eq('persons.global_person_id', personId);
    if (error) throw databaseFailed('the read of registrations', error);

    const keys = new Set<string>();
    for (const { tournaments } of (data ?? []) as unknown as OwnEntry[]) {
      const event = tournaments?.events;
      // The two filters of the career (`fetchCareerRegistrations`): no other Event gives a medal.
      if (!event?.start_date || !isPublicTournamentEmbed(tournaments)) continue;
      if (!countsTowardStats(asEventKind(event.event_kind))) continue;
      keys.add(eventKey(event.name, event.start_date.slice(0, 4)));
    }
    return keys;
  }

  private async download(hemaRatingsId: string): Promise<string> {
    try {
      return await fetchHemaRatingsDetailHtml(hemaRatingsId);
    } catch (error) {
      if (error instanceof HemaRatingsNoPageError) {
        throw new ConflictException({
          code: HEMA_RATINGS_NO_PAGE_CODE,
          message: 'HEMA Ratings has no page for the number on your profile. Check it.',
        });
      }
      this.logger.warn(`the download of a HEMA Ratings page failed: ${logReason(error)}`);
      throw new OperationalUnavailableException('HEMA Ratings did not answer. Try again later.');
    }
  }

  /** Does every section say how many bouts it holds, and were that many read? */
  private checkCounts(counts: readonly SectionCount[]): boolean {
    const uneven = counts.filter((section) => section.parsed !== section.announced);
    if (uneven.length > 0) {
      const numbers = uneven.map(
        (one) => `${one.announced ?? 'no number'} announced, ${one.parsed} read`,
      );
      this.logger.warn(`the bouts of a HEMA Ratings page do not add up: ${numbers.join('; ')}`);
    }
    return counts.every(({ announced, parsed }) => announced !== null && parsed >= announced);
  }
}

/** Was a bout read, on a page where at least one section title could be? */
const hasBouts = (counts: readonly SectionCount[]) =>
  counts.some((section) => section.announced !== null) &&
  counts.some((section) => section.parsed > 0);

/** The medal of one Division at one event, or null. */
function proposalOf(
  entry: ResultEntry,
  known: { weapons: readonly WeaponNames[]; ownEvents: ReadonlySet<string>; complete: boolean },
): MedalProposal | null {
  const { eventId, eventName, year, division } = entry;
  // A year no medal can hold: the profile's save is whole, so one such row would refuse all of it.
  if (year < PROFILE_YEAR_MIN || year > latestProfileYear()) return null;
  const medal = proposeMedal(entry);
  if (!medal) return null;
  return {
    key: `${eventId}|${division}`,
    competition: cutName(eventName),
    year,
    rank: medal.rank,
    weapon: weaponOfDivision(known.weapons, division),
    division,
    stage: medal.fight.stage,
    outcome: medal.fight.outcome,
    // A bout that was not read could contradict any medal of the page.
    sure: medal.sure && known.complete,
    mayCountFromMyClash: known.ownEvents.has(eventKey(eventName, year)),
  };
}
