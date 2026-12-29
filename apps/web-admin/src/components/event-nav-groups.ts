import { roleAtLeast, type OrgMenuProfile, type OrgRole } from '@myclash/types';
import type { NavIconName } from '@myclash/ui';
import type { EventPhaseUses } from '@myclash/types/tournament-format';

/**
 * The event-scoped section of the organiser sidebar (the organisation section is ./org-nav-items),
 * and the rule that decides what a club's menu profile shows. The event entries are split into four
 * collapsible groups; "Event overview" stays ungrouped at the top (rendered directly under
 * the event switcher in {@link OrganizerAdminShell}).
 *
 * The taxonomy lives here (not inline in the shell) so it can be unit-tested
 * — see event-nav-groups.test.ts, which guards against dropping/duplicating a
 * route and asserts every heading key resolves in both locales.
 */
export interface EventNavItem {
  readonly href: string;
  readonly labelKey: string;
  /**
   * Semantic slug resolved to a glyph by `<NavIcon>` at render time — this
   * file stays pure data (no JSX) so its unit test can import it in a plain
   * node environment.
   */
  readonly icon: NavIconName;
  /**
   * Does the entry show when the organisation picks "Workshops only"? Required, so a new entry
   * cannot be added without deciding: the type check refuses one that does not say. The entry is
   * the one owner of this answer; there is no separate hidden list.
   */
  readonly inWorkshops: boolean;
  /**
   * The club role its page needs to load (ruling 893): the menu hides the entry from a member below
   * it, rather than open a page that refuses them. Read off the API's check on the page's main
   * read. Required, for the same reason as `inWorkshops`.
   */
  readonly minRole: OrgRole;
  /**
   * Shown only when the Event has a team Tournament ({@link applyTeamTournaments}). Absent on
   * every entry but Teams and the Armoury: the other pages serve every Event.
   */
  readonly teamsOnly?: true;
  /**
   * The phase the page runs (S3): shown only when a Tournament of the Event uses it
   * ({@link applyFormatUses}). Absent on every entry but Pools, Swiss and Bracket.
   */
  readonly phase?: keyof EventPhaseUses;
}

export interface EventNavGroup {
  readonly key: string;
  readonly headingKey: string;
  readonly items: readonly EventNavItem[];
}

export const EVENT_NAV_OVERVIEW: EventNavItem = {
  href: '',
  labelKey: 'organizer.shell.nav.eventOverview',
  icon: 'eventOverview',
  inWorkshops: true,
  minRole: 'scorekeeper',
};

/** In the order of the work (UX U25): what is prepared, what the day needs, what it leaves. */
export const EVENT_NAV_GROUPS: readonly EventNavGroup[] = [
  {
    key: 'prepare',
    headingKey: 'organizer.shell.eventGroups.prepare',
    items: [
      {
        href: 'tournaments',
        labelKey: 'organizer.shell.nav.tournaments',
        icon: 'tournaments',
        inWorkshops: false,
        minRole: 'read_only',
      },
      {
        href: 'persons',
        labelKey: 'organizer.eventHub.sections.persons',
        icon: 'persons',
        inWorkshops: true,
        minRole: 'read_only',
      },
      {
        href: 'clubs',
        labelKey: 'organizer.shell.nav.clubs',
        icon: 'clubs',
        inWorkshops: true,
        minRole: 'scorekeeper',
      },
      // A team Tournament's entrants, beside the Persons and Clubs of the individual ones.
      {
        href: 'teams',
        labelKey: 'organizer.shell.nav.teams',
        icon: 'teams',
        inWorkshops: false,
        minRole: 'read_only',
        teamsOnly: true,
      },
      {
        href: 'pools',
        labelKey: 'organizer.eventHub.sections.pools',
        icon: 'pools',
        inWorkshops: false,
        minRole: 'read_only',
        phase: 'pools',
      },
      {
        href: 'swiss',
        labelKey: 'organizer.eventHub.sections.swiss',
        icon: 'swiss',
        inWorkshops: false,
        minRole: 'read_only',
        phase: 'swiss',
      },
      {
        href: 'bracket',
        labelKey: 'organizer.eventHub.sections.bracket',
        icon: 'bracket',
        inWorkshops: false,
        minRole: 'read_only',
        phase: 'bracket',
      },
      {
        href: 'workshops',
        labelKey: 'organizer.eventHub.sections.workshops',
        icon: 'workshops',
        inWorkshops: true,
        minRole: 'read_only',
      },
      // Beside Workshops: the timetable sits next to what it times.
      {
        href: 'schedule',
        labelKey: 'organizer.eventHub.sections.schedule',
        icon: 'schedule',
        inWorkshops: true,
        minRole: 'read_only',
      },
      {
        href: 'referees',
        labelKey: 'organizer.eventHub.sections.referees',
        icon: 'referees',
        inWorkshops: false,
        minRole: 'read_only',
      },
      {
        href: 'staff',
        labelKey: 'organizer.eventHub.sections.staff',
        icon: 'staff',
        inWorkshops: true,
        minRole: 'editor',
      },
      // Its reads are the Pools' and the bracket's.
      {
        href: 'print',
        labelKey: 'organizer.printPack.breadcrumb',
        icon: 'print',
        inWorkshops: false,
        minRole: 'read_only',
      },
    ],
  },
  {
    key: 'day',
    headingKey: 'organizer.shell.eventGroups.day',
    items: [
      // Before Live: work the checklist down, then run the Event.
      {
        href: 'day',
        labelKey: 'organizer.startOfDay.navLabel',
        icon: 'startOfDay',
        inWorkshops: false,
        minRole: 'scorekeeper',
      },
      {
        href: 'live',
        labelKey: 'organizer.eventHub.sections.live',
        icon: 'live',
        inWorkshops: false,
        minRole: 'scorekeeper',
      },
      // A team Tournament's Armoury calls (spec "An Armoury call"): it is staffed on the day.
      {
        href: 'armoury',
        labelKey: 'organizer.shell.nav.armoury',
        icon: 'weapons',
        inWorkshops: false,
        minRole: 'read_only',
        teamsOnly: true,
      },
      // The second-black-card reviews: a Fighter waits for the decision, so it is work of the day.
      {
        href: 'penalties',
        labelKey: 'organizer.eventHub.sections.penalties',
        icon: 'penalties',
        inWorkshops: false,
        minRole: 'read_only',
      },
    ],
  },
  {
    key: 'results',
    headingKey: 'organizer.shell.eventGroups.results',
    items: [
      {
        href: 'finalranking',
        labelKey: 'organizer.eventHub.sections.finalRanking',
        icon: 'finalRanking',
        inWorkshops: false,
        minRole: 'read_only',
      },
      {
        href: 'hema-ratings',
        labelKey: 'organizer.eventHub.sections.hemaRatings',
        icon: 'ratings',
        inWorkshops: false,
        minRole: 'admin',
      },
      {
        href: 'statistics',
        labelKey: 'organizer.eventHub.sections.statistics',
        icon: 'statistics',
        inWorkshops: false,
        minRole: 'scorekeeper',
      },
      {
        href: 'clock',
        labelKey: 'organizer.clockReport.navLabel',
        icon: 'clockReport',
        inWorkshops: false,
        minRole: 'scorekeeper',
      },
      {
        href: 'debrief',
        labelKey: 'organizer.debrief.navLabel',
        icon: 'auditLog',
        inWorkshops: false,
        minRole: 'scorekeeper',
      },
    ],
  },
  {
    key: 'admin',
    headingKey: 'organizer.shell.eventGroups.admin',
    items: [
      // None of its pages refer to Workshops or instructors.
      {
        href: 'compensation',
        labelKey: 'organizer.eventHub.sections.compensation',
        icon: 'compensation',
        inWorkshops: false,
        minRole: 'admin',
      },
      {
        href: 'notifications',
        labelKey: 'organizer.eventHub.sections.notifications',
        icon: 'notifications',
        inWorkshops: true,
        minRole: 'admin',
      },
      {
        href: 'photos',
        labelKey: 'organizer.eventHub.sections.photos',
        icon: 'photos',
        inWorkshops: true,
        minRole: 'admin',
      },
      {
        href: 'theme',
        labelKey: 'organizer.eventHub.sections.theme',
        icon: 'theme',
        inWorkshops: true,
        minRole: 'read_only',
      },
      {
        href: 'archive',
        labelKey: 'organizer.archive.navLabel',
        icon: 'archive',
        inWorkshops: true,
        minRole: 'admin',
      },
      {
        href: 'ai-assistant',
        labelKey: 'organizer.eventHub.sections.aiAssistant',
        icon: 'aiAssistant',
        inWorkshops: true,
        minRole: 'admin',
      },
      {
        href: 'chat',
        labelKey: 'organizer.eventHub.sections.chat',
        icon: 'chat',
        inWorkshops: true,
        minRole: 'admin',
      },
    ],
  },
];

// --- menu profile (pure) ------------------------------------------------------

/**
 * The sidebar an organisation's profile shows. `everything` hands back the same arrays. `workshops`
 * keeps the entries marked `inWorkshops` and drops the groups left empty. Only the menu changes: a
 * hidden page still opens from a link.
 */
export function applyMenuProfile<O extends { readonly inWorkshops: boolean }>(
  groups: readonly EventNavGroup[],
  orgItems: readonly O[],
  profile: OrgMenuProfile,
): { groups: readonly EventNavGroup[]; orgItems: readonly O[] } {
  if (profile !== 'workshops') return { groups, orgItems };
  const filtered = groups
    .map((g) => ({ ...g, items: g.items.filter((i) => shownIn(i, profile)) }))
    .filter((g) => g.items.length > 0);
  return { groups: filtered, orgItems: orgItems.filter((i) => shownIn(i, profile)) };
}

/**
 * The sidebar a member's club role opens (ruling 893): an entry below their role goes, and a group
 * left empty with it. Léa, an Editor, no longer sees Photos and Notifications, whose pages refuse
 * her. `role` null is a reader with no membership in this club — platform staff, let in by their
 * platform role — whose reach is decided route by route, so they keep the whole menu. Only the menu
 * changes: a hidden page still answers a link, with the refusal it always gave.
 */
export function applyMemberRole<O extends { readonly minRole: OrgRole }>(
  groups: readonly EventNavGroup[],
  orgItems: readonly O[],
  role: string | null,
): { groups: readonly EventNavGroup[]; orgItems: readonly O[] } {
  if (role === null) return { groups, orgItems };
  const opens = (item: { readonly minRole: OrgRole }) => roleAtLeast(role, item.minRole);
  return {
    groups: groups
      .map((g) => ({ ...g, items: g.items.filter(opens) }))
      .filter((g) => g.items.length > 0),
    orgItems: orgItems.filter(opens),
  };
}

/**
 * The sidebar of an Event with or without a team Tournament (`hasTeamTournament` on the club's
 * Event list): without one, the entries marked `teamsOnly` go. Both groups
 * hold other entries, so none is left empty. Only the menu changes: the Teams
 * page still opens from a link, and says the Event has no team Tournament.
 */
export function applyTeamTournaments(
  groups: readonly EventNavGroup[],
  hasTeamTournament: boolean,
): readonly EventNavGroup[] {
  if (hasTeamTournament) return groups;
  return groups.map((g) => ({ ...g, items: g.items.filter((i) => !i.teamsOnly) }));
}

/**
 * The sidebar of an Event by the phases its Tournaments' formats use (`phaseUses` on the club's
 * Event list, S3): an entry whose phase no Tournament uses goes. Null or unknown (no Tournament
 * yet, or the list not read) hides nothing. Only the menu changes: the page still opens from a
 * link, and says a phase is not in the format when asked for one.
 */
export function applyFormatUses(
  groups: readonly EventNavGroup[],
  uses: EventPhaseUses | null | undefined,
): readonly EventNavGroup[] {
  if (!uses) return groups;
  return groups.map((g) => ({ ...g, items: g.items.filter((i) => !i.phase || uses[i.phase]) }));
}

/**
 * Does `profile` show this entry? The one rule, for the lists above and for an entry the shell
 * builds inline. Only an explicit `workshops` hides: a missing profile shows every entry.
 */
export function shownIn(
  item: { readonly inWorkshops: boolean },
  profile: OrgMenuProfile | undefined,
): boolean {
  return profile !== 'workshops' || item.inWorkshops;
}

export * from './event-nav-collapse';
