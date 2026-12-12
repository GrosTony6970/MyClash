'use client';

import { useEffect, useState } from 'react';
import { apiRequest } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { fetchSelectableRulesets } from '@/lib/selectable-rulesets';

const apiUrl = getPublicApiUrl();

export interface Ruleset {
  code: string;
  version: string;
  label: string;
}
export interface PenaltyRuleset {
  id: string;
  name: string;
}

/** Both lists empty: what the Match rules tab offers until the reads land, or when they fail. */
const NONE = { rulesets: [] as Ruleset[], penaltyRulesets: [] as PenaltyRuleset[] };

/**
 * What the Match rules tab may pin: the rulesets its Event may use, and its club's penalty
 * rulesets. Silent reads: the pinned choice stays shown, and every save reports its own refusal.
 * A failed org resolve leaves the penalty list empty: the platform-wide catalogue is for platform
 * staff. An answer for an Event no longer shown is dropped.
 */
export function useRulesetChoices(orgSlug: string, eventId: string) {
  const [choices, setChoices] = useState(NONE);
  useEffect(() => {
    let live = true;
    void readChoices(orgSlug, eventId).then((read) => {
      if (live) setChoices(read);
    });
    return () => {
      live = false;
    };
  }, [orgSlug, eventId]);
  return choices;
}

async function readChoices(orgSlug: string, eventId: string): Promise<typeof NONE> {
  // The org id, from its slug, for the org-scoped penalty rulesets (it filters out other orgs'
  // public ones).
  const org = await apiRequest<{ id: string }>(
    apiUrl,
    `/api/v1/organizations/slug/${encodeURIComponent(orgSlug)}`,
  );
  const [rulesets, penaltyRulesets] = await Promise.all([
    // Event-scoped, so an org-authored ruleset stays selectable here. The bare /rulesets catalog
    // is registry-only and never contains one.
    fetchSelectableRulesets(apiUrl, eventId),
    org.ok
      ? apiRequest<PenaltyRuleset[]>(
          apiUrl,
          `/api/v1/organizations/${org.data.id}/penalty-rulesets`,
        ).then((r) => (r.ok ? r.data : []))
      : [],
  ]);
  return { rulesets: rulesets as Ruleset[], penaltyRulesets };
}
