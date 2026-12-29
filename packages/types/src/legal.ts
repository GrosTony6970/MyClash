/**
 * legal.ts — the versioned registry of the documents a user agrees to.
 *
 * The TEXT lives on the marketing site (`apps/web-marketing/public/terms`,
 * `.../privacypolicy`, with `/en/...` siblings). It is already written, already
 * indexed, and has no build step to fight. What the database stores is only
 * *who accepted which version, when* — so this file is the single place that
 * says what "the current version" is.
 *
 * `version` is the document's own "Last updated" date, not a serial. It must
 * match the text that is actually published — a version string that has drifted
 * from the page means every stored acceptance points at a document nobody can
 * produce.
 *
 * **Bumping a version is a user-visible act.** Every account whose latest
 * acceptance is older then shows up in `pendingLegal` on `GET /api/v1/me` and
 * is asked to re-accept. Change it when the published text changes, and not to
 * fix a typo in a heading.
 */

export type LegalDocumentKind = 'terms' | 'privacy';

/** Iteration order for anything that must cover every document. */
export const LEGAL_DOCUMENT_KINDS = ['terms', 'privacy'] as const;

export interface LegalPolicy {
  readonly kind: LegalDocumentKind;
  /** The published "Last updated" date, ISO `YYYY-MM-DD`. */
  readonly version: string;
  /**
   * Path on the marketing origin, per locale. French is at the root and English
   * under `/en` — that is how the static site is laid out, not a preference.
   */
  readonly path: {
    readonly en: string;
    readonly fr: string;
  };
}

export const LEGAL_POLICIES: Readonly<Record<LegalDocumentKind, LegalPolicy>> = {
  terms: {
    kind: 'terms',
    // 2026-11-07: §4bis says the organiser and LYON AMHE are jointly
    // responsible for an Event's photos, and who does what (ruling 485); §6.2
    // limits the licence over an Event's photos to operating the platform,
    // never its promotion (482).
    //
    // 2026-08-04: rewrote §2 (three sign-in paths, guest participation, the
    // acceptance record), marked Google OAuth as not yet enabled, added §4bis
    // on organiser obligations, and replaced §12's "continued use is
    // acceptance" with what the product actually does — it asks.
    version: '2026-11-07',
    path: { en: '/en/terms', fr: '/terms' },
  },
  privacy: {
    kind: 'privacy',
    // 2026-12-29: FightBook, which the text never named (§2.4 what is kept, §4 why, §5 who sees it, §6
    // the reports' two years, §6.1 what an erasure deletes). §5 said "Your personal schedule … only you
    // and the organiser": the schedule at an Event is public, and stays so (ruling 2042); the text says it
    // now. §5 promised a switch that hides one's email from followers: there is none, and none is needed,
    // no follower ever sees it. §11 sends to Security, where the download and the deletion are. Bumped: a
    // processing the text did not state, and an untrue sentence.
    //
    // 2026-12-27: the short text for the big screen (rulings 1825, 1842). §2.1 says who writes it (the
    // Fighter on the profile, with no approval; an organiser for one Event, over the profile's or for
    // a Fighter who has none), who can change it and when it goes; §5 says who sees it (the public of
    // the Event, on its screens and their public addresses, and the organisers before that) and that
    // the public profile does not show it; §6.1 erases it with the account, and §2.1 also when the
    // person unlinks the profile. The text is shown before a bout of the final stages, not of the final
    // alone: the organiser's setting reaches the quarter-finals. §5 says, for the profile photo too,
    // that an Event's screens show it: the scoreboard already did. §4 gains the purpose "presenting the
    // fighters of a bout of the final stages to the hall", on the organiser's and our legitimate
    // interest. Bumped: new data that the public sees; everyone is asked to accept the new text.
    //
    // 2026-12-25: §9 lists `mc_signed_out`, `mc_guest_left` and `mc_staff_left`,
    // the notes of a sign-out made with no network. Bumped: cookies the text did not state.
    //
    // 2026-12-24: §9.1 says what a phone keeps so that MyClash opens with no
    // network (copies of the event pages opened, the pass, the schedule, the list
    // of one's events, the account in use, what was left open), for how long, and when it goes: at a sign-out, at the end
    // of a guest session, when another person signs in. Bumped: a storage on the
    // person's own device that the text did not state (ruling 1763); everyone is
    // asked to accept the new text.
    //
    // 2026-12-22: HEMA Ratings. §7.2 says the Fighter's own results are read
    // at their press, to propose medals, and only the saved medals are kept
    // (§2.1 names that source of the honours). It also says, for the first
    // time, what is stored: a nightly copy of the public list of fighters,
    // people outside MyClash included, for 7 days (ruling 1519), and the
    // history of the ratings of the numbers recorded here, with no end date
    // (§6). Bumped: a new reading of a person's results, and a storage the
    // text did not state.
    //
    // 2026-12-09: the team rules (slices 7a and 7b). §2.1 splits the birth
    // date from the gender ("Woman", "Man", "Other" or "Not said"): who sets
    // it (the organiser on an entry, the Fighter on her profile), who sees it,
    // hidden on the public profile unless shown, read from a claimed profile
    // when the entry holds none, nothing copied, the profiles' old genders
    // cleared. §2.2 names the HEMA Ratings rating frozen when a member is named
    // on a team with a rating rule, and an organiser's "Accept as it is"; §4
    // gains the purpose "checking the team rules"; §5 splits the birth date
    // and gender row from the never-public one; §6.1 erases the gender and
    // deletes the frozen ratings; §7.2 says when the ratings are read for a
    // team. Bumped: this EXPANDS processing (gender for the team rules, the
    // frozen team rating) and corrects two untrue sentences, §2.1's "used for
    // age and category eligibility" and §5's "Date of birth … Never public"
    // (ruling 1265); everyone is asked to accept the new text.
    //
    // 2026-11-11: §3 says a person with an account may put themselves on an
    // Event's list from a Workshop page, when its organiser allows it (rulings
    // 516, 568): the entry carries the profile's name (or a typed one) and the
    // account's address. Bumped: this EXPANDS processing; everyone is asked to
    // accept the new text (ruling 571). Also: §2.1 names what an organiser or
    // the instructor writes about a workshop's instructor (a bio, a club line, a
    // photo), and §5 says a profile photo and bio are public on the public profile
    // and on the pages of the workshops one teaches (ruling 576; the old "visible
    // to signed-in users" was untrue). Added before any deploy of this version,
    // so under the same date.
    //
    // 2026-11-08: §6.1 says a copy of the database is kept on our server for
    // about 30 days before each update (499), and that a restore can bring back
    // data deleted after the copy, which we delete again (500); §10's backup line
    // no longer calls every copy encrypted and off-site. Bumped: the text a
    // person accepts changed, and 2026-11-07 may already be deployed.
    //
    // 2026-11-07: the organiser and LYON AMHE are jointly responsible for an
    // Event's photos (§1.1, §3bis; ruling 485); §6.1 and §3bis say the encrypted
    // database backups keep deleted data about 60 days (481); §2.7 says what the
    // server logs record and how long they last, and no longer claims we record
    // no page visits (484, 486); §3bis tells a parent how to have a photo of
    // their child removed (483); §3bis's moderators include MyClash's platform
    // administrators (494), added before any deploy of this version, so under
    // the same date. Bumped: the text a person accepts changed.
    //
    // 2026-11-06: §3bis on Event photos (new processing: images of people, the
    // sender's name, the phone's cookie, the 30-day deletion, the organiser's
    // zip); §1.1, §2.4, §4, §5, §6, §6.1, §7 and §11 point at it. Bumped: this
    // EXPANDS processing (rulings 472-473). §9 now lists every cookie (`mc_staff`
    // and `mc_theme` were missing since 2026-08-04) and §2 no longer counts the
    // export's tables and files, which had drifted (ruling 474).
    //
    // 2026-10-29: rewrote what §7, §7.1 and §8 say Sentry receives. The policy
    // said no IP address and no personal data reach it; Sentry 10 did not honour
    // its own "no personal data" switch and sent cookies, tokens, bodies and
    // query strings. With Sentry 11 the browser's reports, performance traces
    // and session signals now RECORD the browser's IP address and type, and
    // the text says so; server reports carry no IP. Bumped, not corrected in
    // place: this EXPANDS processing, and legal_acceptances is append-only, so
    // everyone is asked to accept the new text.
    //
    // 2026-08-11: corrected §7 and §8. The 2026-08-04 rewrite fixed the
    // template's "Sentry self-hosted" claim by calling Sentry a US transfer,
    // and overshot — the DSN points at Sentry's European region, so the logs
    // are stored in Germany and were never a transfer out of the EU at all.
    // §8 now lists two flows, not three. Separately, the marketing site stopped
    // loading Google Fonts, which was an undisclosed fourth flow reaching
    // Google from every page including this one; §8's undertaking to name them
    // all is true as written for the first time.
    //
    // Bumped rather than corrected in place: legal_acceptances is append-only
    // and exists to answer "what exactly did this user agree to", which two
    // different texts sharing version 2026-08-04 would destroy. The change
    // narrows what we claim leaves the EU, so it expands no processing.
    //
    // 2026-08-04: full rewrite. The previous text was a template that
    // described a different product and stated four things that were false of
    // this one — Sentry self-hosted, no transfers outside the EU, analytics
    // cookies behind a consent panel that did not exist, and a 30-day
    // deletion grace period. See docs/decisions/ADR-012-cookie-consent.md.
    version: '2026-12-29',
    path: { en: '/en/privacypolicy', fr: '/privacypolicy' },
  },
};

/** The versions a client must echo back for its acceptance to be recorded. */
export function currentLegalVersions(): Record<LegalDocumentKind, string> {
  return {
    terms: LEGAL_POLICIES.terms.version,
    privacy: LEGAL_POLICIES.privacy.version,
  };
}

/**
 * Is this the version currently published? The server asks this before storing
 * an acceptance, so a client running a cached bundle cannot record agreement to
 * a document that has since been revised — it gets a 400 and reloads instead.
 */
export function isLegalVersionCurrent(kind: LegalDocumentKind, version: string): boolean {
  return LEGAL_POLICIES[kind].version === version;
}

/**
 * Absolute URL of a policy on the marketing origin. Unknown locales fall back
 * to English rather than 404ing on a path that does not exist.
 */
export function legalPolicyUrl(
  kind: LegalDocumentKind,
  locale: string,
  marketingOrigin: string,
): string {
  const policy = LEGAL_POLICIES[kind];
  const path = locale === 'fr' ? policy.path.fr : policy.path.en;
  return `${marketingOrigin.replace(/\/+$/, '')}${path}`;
}
