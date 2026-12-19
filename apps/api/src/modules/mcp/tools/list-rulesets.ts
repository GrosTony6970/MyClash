/**
 * list-rulesets.ts — the rulesets a Tournament may use (design S2, rulings 1047, 1050). Without an
 * Event: the built-ins, as the public `GET /rulesets` lists them. With an Event: the ones a
 * Tournament there may be pointed at, as `GET /rulesets/for-event/:eventId` lists them, behind its
 * bar (an admin of the Event's club: a club's own rulesets are its business). Read-only.
 */
import { ForbiddenException } from '@nestjs/common';
import { assertCanManageEvent } from '../../../common/auth/event-authz';
import type { RulesetSummary } from '../../rulesets/ruleset-summary';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { guideOf } from './guide-address';
import type { McpRefusal } from './mcp-answer';
import { noEventRefusal, readableEventBySlug } from './readable-event';

export interface ListedRuleset {
  code: string;
  version: string;
  label: string;
  /** False for a built-in, true for a ruleset a club wrote. */
  custom: boolean;
}

export interface ListRulesetsAnswer {
  rulesets: ListedRuleset[];
  guide?: { en: string; fr: string };
}

/**
 * A ruleset by its handle and name: these four named fields leave, nothing else. A summary holds no
 * id today; a field it gains later (an id included) stays out until it is named here.
 */
const listed = ({ code, version, label, custom }: RulesetSummary): ListedRuleset => ({
  code,
  version,
  label,
  custom,
});

export async function listRulesets(
  eventSlug: string | undefined,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<ListRulesetsAnswer | McpRefusal> {
  const guide = guideOf(deps.domain, 'rulesets');
  if (eventSlug === undefined) {
    return { rulesets: deps.rulesets.builtIns().map(listed), ...guide };
  }
  const event = await readableEventBySlug(eventSlug, caller, deps);
  if (!event) return noEventRefusal(eventSlug);
  let orgId: string;
  try {
    orgId = await assertCanManageEvent(deps, event.id, caller.userId, 'admin');
  } catch (refused) {
    if (!(refused instanceof ForbiddenException)) throw refused;
    return { refusal: `Only the organisation's admins can see the rulesets of ${event.name}.` };
  }
  const withDrafts = await deps.rulesets.draftsOfferedTo(caller.userId);
  const rulesets = await deps.rulesets.listForOrganization(orgId, { withDrafts });
  return { rulesets: rulesets.map(listed), ...guide };
}
