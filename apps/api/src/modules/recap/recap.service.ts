import { Injectable } from '@nestjs/common';
import type { RecapAnswer } from '@myclash/types/recap';
import { eventNotFound } from '../../common/auth/event-read-gate';
import { OwnWordsError } from '../../common/log-reason';
import { RulesetResolver } from '../matches/ruleset-resolver.service';
import { PrivacyService } from '../persons/privacy.service';
import { presentedPersonOf } from '../presentation/presentation-members';
import { personName } from '../referees/referee-match-assignments';
import { SupabaseService } from '../supabase/supabase.service';
import { KeptPlacementsService } from '../tournament-placement/kept-placements.service';
import { readCrewPart } from './cards-crew';
import { readTeamPart } from './cards-team';
import { readWorkshopPart } from './cards-workshop';
import { readFighterPart } from './fighter-part';
import { type NamedRow, readNamed, readRecapEvent, type RecapEventRow } from './fighter-reads';
import { bestWinOf, pickCards, placesCard } from './pick-cards';
import { isReady, partKey, type RecapPart, type RecapPerson } from './recap-parts';
import { RecapPartsService } from './recap-parts.service';
import { idsOf } from './recap-reads';

/**
 * Does the Event hold anything of this account? A row on its roster, something done, or something still to come
 * (then the part is not over). A referee whose every bout was voided has none: there is nothing to show either.
 */
const hasTie = ({ personId }: RecapPerson, { did, over }: RecapPart): boolean =>
  personId !== null || !over || Object.values(did).includes(true);

/**
 * The recap of one person at one Event (rulings 1900 to 1929), made at each ask and never stored (1908). Whether
 * there is one is `RecapPartsService`'s question. Each card is there when it is true, and `pickCards` takes the first.
 * A recap that is ready has one card at least: with none left it is a fault (ruling 1922), never an empty list.
 */
@Injectable()
export class RecapService {
  // Value imports, not `import type`: Nest needs the runtime classes for DI metadata.
  constructor(
    private readonly supabase: SupabaseService,
    private readonly parts: RecapPartsService,
    private readonly placements: KeptPlacementsService,
    private readonly rulesets: RulesetResolver,
    private readonly privacy: PrivacyService,
  ) {}

  /** An unknown Event, one hidden from the public and one she has no tie to are the same 404. */
  async recapOf(userId: string, eventId: string, now: Date): Promise<RecapAnswer> {
    const [person] = await this.parts.peopleOfUser(userId, [eventId]);
    if (!person) throw eventNotFound(eventId);
    const part = (await this.parts.partsOf([person], now)).get(partKey(person));
    if (!part || !hasTie(person, part)) throw eventNotFound(eventId);
    if (!isReady(part)) return { ready: false };

    const db = this.supabase.service;
    const [event, named] = await Promise.all([readRecapEvent(db, eventId), readNamed(db, person)]);
    // Deleted since the part was read.
    if (!event || !named) throw eventNotFound(eventId);

    const [own, team, crew, workshops] = await this.readDeeds(person, part, event, named);
    // Her own bouts and her team's are compared here.
    const wins = [own?.bestWin, team?.bestWin].filter((win) => win !== undefined);
    const cards = pickCards({
      ...own?.cards,
      ...team?.cards,
      ...crew?.cards,
      ...workshops.cards,
      places: placesCard([...(own?.places ?? []), ...(team?.places ?? [])]),
      bestWin: bestWinOf(wins)?.card,
    });
    // Every deed has a card, so none left means that they could not be read. The page then offers Try again.
    if (cards.length === 0) throw new OwnWordsError('the cards of a recap: none could be made');
    const { givenName, familyName, photoUrl } = presentedPersonOf(named);
    return {
      ready: true,
      event: {
        name: event.name,
        startDate: event.start_date,
        endDate: event.end_date,
        timezone: event.timezone,
      },
      person: { givenName, familyName, club: named.clubs?.name ?? null, photoUrl },
      did: {
        bouts: (own?.bouts ?? 0) + (team?.bouts ?? 0),
        weapons: idsOf([...(own?.weapons ?? []), ...(team?.weapons ?? [])]),
        crewBouts: crew?.bouts ?? 0,
        followed: workshops.followed,
        taught: workshops.taught,
      },
      cards,
    };
  }

  /** Side by side, and each reads only what she did. */
  private readDeeds(
    person: RecapPerson,
    { did }: RecapPart,
    { start_date: firstDay }: RecapEventRow,
    named: NamedRow,
  ) {
    const db = this.supabase.service;
    const deps = { db, placements: this.placements, rulesets: this.rulesets };
    const fought = did.fought ? person.personId : null;
    return Promise.all([
      fought === null ? undefined : readFighterPart(deps, fought, person.globalPersonId, firstDay),
      fought === null ? undefined : readTeamPart(deps, fought, personName(named)),
      did.refereed ? readCrewPart(db, person) : undefined,
      readWorkshopPart(db, person, did, (ids) => this.privacy.hiddenWorkshopGlobalPersonIds(ids)),
    ]);
  }
}
