/**
 * Checks 7 and up of the RLS probe (`scripts/db-rls-probe.mjs`), each in a module of its own.
 * The probe script is at the line cap: a new check is added here, not there.
 */

import { accountEmailsFailures } from './account-emails-probe.mjs';
import { aiUsageStatusFailures } from './ai-usage-status-probe.mjs';
import { deadPolicyFailures } from './dead-policy-probe.mjs';
import { fighterStatusFailures } from './fighter-status-probe.mjs';
import { fightersStatusUnderFailures } from './fighters-status-under-probe.mjs';
import { forfeitDrawFailures } from './forfeit-draw-probe.mjs';
import { forfeitRulesFailures } from './forfeit-rules-probe.mjs';
import { functionDoorFailures } from './function-door-probe.mjs';
import { globalPersonsDoorFailures } from './global-persons-door-probe.mjs';
import { matchRulesFailures } from './match-rules-probe.mjs';
import { platformActivityFailures } from './platform-activity-probe.mjs';
import { programmeWritesFailures } from './programme-writes-probe.mjs';
import { pushAddressFailures } from './push-address-probe.mjs';
import { replacedForfeitFailures } from './replaced-forfeit-probe.mjs';
import { rosterHolderFailures } from './roster-holder-probe.mjs';
import { rulesWriteFailures } from './rules-write-probe.mjs';
import { rulesetPairFailures } from './ruleset-pair-probe.mjs';
import { signedInReadsFailures } from './signed-in-reads-probe.mjs';
import { swissFailures } from './swiss-probe.mjs';
import { swissStatusFailures } from './swiss-status-probe.mjs';
import { teamTablesFailures } from './team-tables-probe.mjs';
import { tfV1CopiesFailures } from './tf-v1-copies-probe.mjs';
import { webWriteDoorsFailures } from './web-write-doors-probe.mjs';

/** What is wrong, as sentences; none when all is right. Each check leaves no row behind. */
export async function laterCheckFailures(tx) {
  return [
    ...(await accountEmailsFailures(tx)),
    ...(await pushAddressFailures(tx)),
    ...(await rosterHolderFailures(tx)),
    ...(await rulesetPairFailures(tx)),
    ...(await matchRulesFailures(tx)),
    ...(await programmeWritesFailures(tx)),
    ...(await rulesWriteFailures(tx)),
    ...(await forfeitRulesFailures(tx)),
    ...(await forfeitDrawFailures(tx)),
    ...(await fighterStatusFailures(tx)),
    ...(await swissFailures(tx)),
    ...(await swissStatusFailures(tx)),
    ...(await tfV1CopiesFailures(tx)),
    ...(await fightersStatusUnderFailures(tx)),
    ...(await webWriteDoorsFailures(tx)),
    ...(await globalPersonsDoorFailures(tx)),
    ...(await signedInReadsFailures(tx)),
    ...(await deadPolicyFailures(tx)),
    ...(await functionDoorFailures(tx)),
    ...(await teamTablesFailures(tx)),
    ...(await aiUsageStatusFailures(tx)),
    ...(await replacedForfeitFailures(tx)),
    ...(await platformActivityFailures(tx)),
  ];
}
