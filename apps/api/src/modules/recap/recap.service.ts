import { Injectable } from '@nestjs/common';
import type { RecapAnswer } from '@myclash/types/recap';
import { eventNotFound } from '../../common/auth/event-read-gate';
import { RulesetResolver } from '../matches/ruleset-resolver.service';
import { presentedPersonOf } from '../presentation/presentation-members';
import { SupabaseService } from '../supabase/supabase.service';
import { KeptPlacementsService } from '../tournament-placement/kept-placements.service';
import { readFighterPart } from './fighter-part';
import { readNamed, readRecapEvent } from './fighter-reads';
import { pickCards, placesCard, type RecapCards } from './pick-cards';
import { isReady, partKey, type RecapPart, type RecapPerson } from './recap-parts';
import { RecapPartsService } from './recap-parts.service';

/**
 * Does the Event hold anything of this account? A row on its roster, something done, or something still to come
 * (then the part is not over). A referee whose every bout was voided has none: there is nothing to show either.
 */
const hasTie = ({ personId }: RecapPerson, { did, over }: RecapPart): boolean =>
  personId !== null || !over || Object.values(did).includes(true);

/**
 * The recap of one person at one Event (rulings 1900 to 1929), made at each ask and never stored (1908). Whether
 * there is one is `RecapPartsService`'s question. Each card is there when it is true, and `pickCards` takes the first.
 */
@Injectable()
export class RecapService {
  // Value imports, not `import type`: Nest needs the runtime classes for DI metadata.
  constructor(
    private readonly supabase: SupabaseService,
    private readonly parts: RecapPartsService,
    private readonly placements: KeptPlacementsService,
    private readonly rulesets: RulesetResolver,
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

    const deps = { db, placements: this.placements, rulesets: this.rulesets };
    const fighter =
      person.personId === null
        ? undefined
        : await readFighterPart(deps, person.personId, person.globalPersonId, event.start_date);
    const cards: RecapCards = {
      ...fighter?.cards,
      places: placesCard(fighter?.places ?? []),
      bestWin: fighter?.bestWin?.card,
    };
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
        bouts: fighter?.bouts ?? 0,
        weapons: fighter?.weapons ?? [],
        crewBouts: 0,
        followed: 0,
        taught: 0,
      },
      cards: pickCards(cards),
    };
  }
}
