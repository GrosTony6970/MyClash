import type {
  AgreedSpar,
  EventFindCard,
  FightBookEvent,
  FightBookSettings,
  FindCard,
  IncomingSparRequest,
  MySpars,
  SentSparRequest,
  SparFighter,
} from '../../../packages/types/src/fightbook';
import type { MedalProposal } from '../../../packages/types/src/medal-proposals';
import type { ConsentView } from '../../../packages/types/src/oauth-consent';

/**
 * The invented people and answers of the guide's fighter pictures. Nobody here exists: no real
 * fighter may appear in the public guide (hard rule 7). They hold no photo, so the screens show
 * initials. Each answer has the API's own type, so a changed shape breaks this file, not a picture.
 */

/** Saturday morning of the guide's Event, which every picture of the guide shows. */
export const NOW = '2099-05-02T08:30:00.000Z';
const SATURDAY = '2099-05-02';
const SUNDAY = '2099-05-03';
const EVENT = 'Testville Open 2099';

const person = (n: number, name: string, club: string): SparFighter => ({
  globalPersonId: `00000000-0000-4000-8000-00000000000${n}`,
  name,
  photoUrl: null,
  club,
});

const maelle = person(1, 'Maëlle Tournefer', "Salle d'Armes de Testville");
const robin = person(2, 'Robin Vaillepierre', 'Les Lames du Moulin');
const ines = person(3, 'Inès Montclar', 'Escrime ancienne de Boisvert');
const oscar = person(4, 'Oscar Lambrecq', 'Les Lames du Moulin');

export const SETTINGS: FightBookSettings = {
  hasProfile: true,
  enabled: true,
  showStars: true,
  dailyLimit: null,
  sparred: 7,
  stars: { average: 4.8, count: 5 },
};

const saturday = {
  kind: 'event' as const,
  eventName: EVENT,
  day: SATURDAY,
  place: null,
  markFrom: `${SATURDAY}T00:00:00.000+02:00`,
  markUntil: `2099-05-05T00:00:00.000+02:00`,
  cancelUntil: `${SUNDAY}T00:00:00.000+02:00`,
};

export const INBOX: IncomingSparRequest[] = [
  {
    ...saturday,
    id: 'ask-1',
    asker: maelle,
    time: '16:30',
    weapons: ['Longsword'],
    message: 'After the pools, if your legs still hold?',
  },
];

const sent: SentSparRequest = {
  kind: 'event',
  eventName: EVENT,
  day: SUNDAY,
  place: null,
  id: 'ask-2',
  receiver: ines,
  time: '10:00',
  weapons: ['Rapier'],
  message: null,
  status: 'pending',
  comment: null,
};

const agreed: AgreedSpar = {
  ...saturday,
  id: 'spar-1',
  partner: robin,
  iAsked: true,
  time: '14:00',
  weapons: ['Longsword', 'Sabre'],
  message: null,
  status: 'agreed',
  cancelledByMe: null,
  cancelMessage: null,
  myReview: null,
  theirThanks: null,
  note: null,
  partnerFavourite: true,
  iFlagged: false,
};

export const SPARS: MySpars = { spars: [agreed], sent: [sent] };

export const EVENTS: FightBookEvent[] = [
  { id: 'event-1', name: EVENT, days: [SATURDAY, SUNDAY], today: SATURDAY, freeUntil: null },
];

const card = (fighter: SparFighter, weapons: string[], favourite = false): FindCard => ({
  fighter,
  weapons,
  favourite,
});

export const AT_EVENT: EventFindCard[] = [
  { ...card(oscar, ['Longsword', 'Dussack']), freeNow: true },
  { ...card(robin, ['Longsword', 'Sabre'], true), freeNow: false },
  { ...card(ines, ['Rapier']), freeNow: false },
];

export const EVERYBODY: FindCard[] = [
  card(maelle, ['Longsword', 'Rapier']),
  card(oscar, ['Longsword', 'Dussack']),
];

export const WEAPONS = [
  { id: '10000000-0000-4000-8000-000000000001', name: 'Longsword' },
  { id: '10000000-0000-4000-8000-000000000002', name: 'Rapier' },
  { id: '10000000-0000-4000-8000-000000000003', name: 'Sabre' },
];

const medal = (key: string, rank: 1 | 2 | 3, more: Partial<MedalProposal>): MedalProposal => ({
  key,
  competition: 'Boisvert Spring Open',
  year: 2098,
  rank,
  weapon: 'Longsword',
  division: 'Mixed Steel Longsword',
  stage: 'Gold medal match',
  outcome: rank === 2 ? 'LOSS' : 'WIN',
  sure: true,
  mayCountFromMyClash: false,
  ...more,
});

export const MEDALS: MedalProposal[] = [
  medal('m1', 2, {}),
  medal('m2', 3, {
    competition: 'Moulin Cup',
    year: 2097,
    weapon: 'Sabre',
    division: 'Mixed Steel Sabre',
    stage: 'Bronze medal match',
  }),
];

export const CONSENT: ConsentView = {
  kind: 'ask',
  clientName: 'Claude',
  callback: 'claude',
  scopes: ['email', 'profile'],
};
