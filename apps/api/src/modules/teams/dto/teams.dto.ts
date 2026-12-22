import { SUPPORTED_LOCALES, type Locale } from '@myclash/i18n';
import { TEAM_OUT_STATUSES } from '@myclash/types/team-out';
import { acceptableKindsFor, TEAM_RULE_BOUNDS } from '@myclash/types/team-rules';
import { TEAM_DRAW_MAX_PEOPLE, type RosterAsRead } from '@myclash/types/team-view';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * A team of a team Tournament (0281 `teams`, 0283 `logo_url`). The bounds are the table's checks:
 * a name of 1 to 120 characters once trimmed (`teams_name_filled`), a size of 1 to 10
 * (`teams_size_range`). The colour is a token, as a Tournament's (`events.dto.ts`). An existing
 * team's size changes through the members write only (slice 1c-2a, call 3).
 */
const name = z.string().trim().min(1).max(120);
const size = z.number().int().min(1).max(10);
const seed = z.number().int().min(1).nullish();

const createTeamSchema = z
  .object({
    name,
    /** The Tournament's `team_default_size` when omitted. */
    size: size.optional(),
    color: z.string().max(32).nullish(),
    seed,
  })
  .strict();
export class CreateTeamDto extends createZodDto(createTeamSchema) {}

const updateTeamSchema = z
  .object({
    name: name.optional(),
    /** Null clears it. */
    color: z.string().max(32).nullish(),
    /** Null clears it. */
    seed,
    /** Null removes the logo; a new one comes through the upload route only. */
    logoUrl: z.null().optional(),
  })
  .strict();
export class UpdateTeamDto extends createZodDto(updateTeamSchema) {}

/**
 * The id of a Person as the caller read it, in the letter case the database answers. Postgres takes
 * either case, but what was read is compared as text (`isAsShown`, `isSameRoster`, who a draw finds on a
 * team or on the Event): an id in capitals was another person, and the team "changed" for ever.
 */
const personIdAsRead = z.uuid().toLowerCase();

/**
 * What the organiser accepts as it is, each finding as she was shown it (`ShownFinding`, ruling 1080):
 * the API takes one only when it is still that one. The widest set of kinds: it takes a kind only when
 * its finding is acceptable for this team now (Call 36). One rule per kind, so one finding.
 */
const shownFindings = z
  .array(
    z
      .object({
        kind: z.enum(acceptableKindsFor(true)),
        status: z.enum(['breaks', 'missing']),
        numbers: z.record(z.string(), z.number()),
        /** None for the women rule: who has no known gender is not sent. */
        personIds: z.array(personIdAsRead).max(20),
      })
      .strict(),
  )
  .max(TEAM_RULE_BOUNDS.rules.max)
  .refine(
    (list) => new Set(list.map((shown) => shown.kind)).size === list.length,
    'A kind of rule is sent twice',
  );

/** The size and the members as the caller read them, in any order (`RosterAsRead`, ruling 1080). */
const rosterAsRead = z
  .object({
    size,
    members: z
      .array(
        z
          .object({
            personId: personIdAsRead,
            /** Null for a Reserve. */
            position: z.number().int().min(1).max(10).nullable(),
            captain: z.boolean(),
          })
          .strict(),
      )
      .max(20),
  })
  .strict();

/**
 * The whole roster of a team, saved at once (0291 `replace_team_members`): its size, the Persons on
 * its numbered Slots ("seats" on screen), its Reserves, and its Captain, any named member (ruling
 * 1121). A Slot not sent is empty.
 *
 * Only the body's own shape is checked here: each seat number once, each Person once over the seats
 * and the Reserves, the Captain among them. What depends on the size or on other rows (a seat above
 * the size, more than 10 seats and Reserves, a Person of another Event or of another team) is the
 * database's to refuse, by name (call 4).
 *
 * `expected` is not the roster of now: 409 `team_changed` (0342), so a save never undoes another
 * organiser's.
 */
const replaceTeamMembersSchema = z
  .object({
    size,
    seats: z
      .array(z.object({ position: z.number().int().min(1).max(10), personId: z.uuid() }).strict())
      .max(10),
    reserves: z.array(z.uuid()).max(10),
    /** Null for no Captain. */
    captainPersonId: z.uuid().nullable(),
    expected: rosterAsRead,
    /** "Save and accept" (slice 7a, Call 15). */
    accept: shownFindings.optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    const positions = body.seats.map((seat) => seat.position);
    if (new Set(positions).size !== positions.length) {
      ctx.addIssue({ code: 'custom', path: ['seats'], message: 'A seat number is sent twice' });
    }
    const persons = [...body.seats.map((seat) => seat.personId), ...body.reserves];
    if (new Set(persons).size !== persons.length) {
      ctx.addIssue({ code: 'custom', path: ['reserves'], message: 'A Person is sent twice' });
    }
    if (body.captainPersonId !== null && !persons.includes(body.captainPersonId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['captainPersonId'],
        message: 'The Captain is not a named member',
      });
    }
  });
export class ReplaceTeamMembersDto extends createZodDto(replaceTeamMembersSchema) {}

/**
 * "Accept as it is" (slice 7a T7, Call 15): at least one finding, and the roster it was shown for. A
 * finding may name nobody ("2 of one Club"), so the roster says whether the team is still the one
 * accepted: 409 `team_changed` when it is not.
 */
const acceptTeamRulesSchema = z
  .object({
    findings: shownFindings.refine((list) => list.length > 0, 'Send at least one finding'),
    expected: rosterAsRead,
  })
  .strict();
export class AcceptTeamRulesDto extends createZodDto(acceptTeamRulesSchema) {}

/**
 * "Take out" and "Bring back" (slice 8, rulings 1338, 1341; Call 84): the word the team goes out
 * with, null to bring it back, and the status the screen read (`expected`, null for a team in).
 * Both are required: a press whose `expected` is not the stored status is refused
 * (`team_status_changed`, Race 1).
 */
const setTeamOutSchema = z
  .object({
    outStatus: z.enum(TEAM_OUT_STATUSES).nullable(),
    expected: z.enum(TEAM_OUT_STATUSES).nullable(),
  })
  .strict();
export class SetTeamOutDto extends createZodDto(setTeamOutSchema) {}

/**
 * "Draw teams" (slice 5): the people ticked, each once, in the order shown, and the mode: deal that
 * order in a snake, or shuffle it first. `TEAM_DRAW_MAX_PEOPLE` at most: the dialog says so first.
 * `locale`: the language of the organiser's screen; the teams are named in it (ruling 1425).
 */
const drawTeamsSchema = z
  .object({
    personIds: z
      .array(personIdAsRead)
      .min(1)
      .max(TEAM_DRAW_MAX_PEOPLE)
      .refine((ids) => new Set(ids).size === ids.length, 'A Person is ticked twice'),
    mode: z.enum(['order', 'random']),
    locale: z.enum(SUPPORTED_LOCALES as readonly [Locale, ...Locale[]]),
  })
  .strict();
export class DrawTeamsDto extends createZodDto(drawTeamsSchema) {}

/** The weapon the draw's list is sorted by; none: the Tournament's. */
const drawCandidatesQuerySchema = z
  .object({ weapon: z.string().trim().min(1).max(120).optional() })
  .strict();
export class DrawCandidatesQueryDto extends createZodDto(drawCandidatesQuerySchema) {}

/** The body's `expected` as 0342's `p_expected` takes it. */
export function expectedRoster({ expected }: { expected: RosterAsRead }) {
  return {
    size: expected.size,
    members: expected.members.map((member) => ({
      person_id: member.personId,
      position: member.position,
      is_captain: member.captain,
    })),
  };
}

/** The body as 0291's `p_members` takes it: one row per named member, a Reserve with no position. */
export function memberRows(
  body: Pick<ReplaceTeamMembersDto, 'seats' | 'reserves' | 'captainPersonId'>,
) {
  const row = (personId: string, position: number | null) => ({
    person_id: personId,
    position,
    is_captain: personId === body.captainPersonId,
  });
  return [
    ...body.seats.map((seat) => row(seat.personId, seat.position)),
    ...body.reserves.map((personId) => row(personId, null)),
  ];
}
