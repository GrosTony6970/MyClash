/**
 * apps/web-admin/src/lib/selectable-rulesets.ts
 *
 * Fetch the rulesets a tournament in this event may be pointed at.
 *
 * `GET /rulesets` returns only the coded built-ins, so both tournament
 * pickers used to make an org-authored ruleset unselectable no matter how
 * far its author took it through authoring, publishing and sharing.
 * `for-event/:eventId` returns those built-ins plus the owning org's own and
 * publicly-shared rulesets — every one of them resolved server-side first, so
 * anything listed here is genuinely usable.
 */

export interface SelectableRuleset {
  code: string;
  version: string;
  label: string;
  /** False for the coded built-ins, true for an org-authored ruleset. */
  custom?: boolean;
}

/**
 * The choices a picker shows. The list offers the latest version of each ruleset
 * only, none that is archived, and nothing until it is read: a Tournament's pin
 * it does not hold would show a blank choice, which reads as data loss. So the
 * pin is added: an earlier built-in named for the end rules it keeps, an
 * earlier club ruleset by its version, and one the list says nothing of by its
 * code.
 */
export function withPinnedVersion(
  list: SelectableRuleset[],
  pinned: { code: string; version: string },
  earlierLabel: (code: string, version: string) => string,
): SelectableRuleset[] {
  const { code, version } = pinned;
  if (list.some((r) => r.code === code && r.version === version)) return list;
  const latest = list.find((r) => r.code === code);
  if (!latest) return [...list, { code, version, label: code }];
  const label = latest.custom ? `${latest.label} (${version})` : earlierLabel(code, version);
  return [...list, { code, version, label, custom: latest.custom }];
}

/**
 * Falls back to the coded catalog when the event-scoped call fails.
 *
 * The endpoint requires org 'admin' — the same role tournament creation
 * requires — so a lower-privileged viewer gets a 403. They cannot save a
 * ruleset change anyway: the built-ins keep the pin named as the list names
 * it, where an empty list leaves `withPinnedVersion` its code alone.
 *
 * Any other failure is `incomplete`: the club's own rulesets are missing from
 * a list that looks whole.
 */
export async function fetchSelectableRulesets(
  apiUrl: string,
  eventId: string | undefined,
): Promise<{ rulesets: SelectableRuleset[]; incomplete: boolean }> {
  let refused = false;
  if (eventId) {
    const scoped = await fetchRenewingLogin(apiUrl, `/api/v1/rulesets/for-event/${eventId}`, {
      credentials: 'include',
    }).catch(() => null);
    if (scoped?.ok) {
      return { rulesets: (await scoped.json()) as SelectableRuleset[], incomplete: false };
    }
    refused = scoped?.status === 403;
  }

  const coded = await fetchRenewingLogin(apiUrl, '/api/v1/rulesets', {
    credentials: 'include',
  }).catch(() => null);
  return {
    rulesets: coded?.ok ? ((await coded.json()) as SelectableRuleset[]) : [],
    incomplete: !refused || !coded?.ok,
  };
}
import { fetchRenewingLogin } from '@myclash/api-client';
