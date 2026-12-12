'use client';

import { useI18n } from '@myclash/next-i18n/client';
import type { TeamSwapRule } from '@myclash/types/team-swap';
import { ChoiceCards } from '@/components/ChoiceCards';
import { swapRefusalKey } from '@/lib/rules-change-refusal';
import { DuelsFields } from './DuelsFields';
import { kindOfRow } from './entrant-kind';
import { TEAM_BOUTS, teamBoutOf, teamBoutRefusal, withTeamBout, type TeamBout } from './team-bout';
import { isTeam, scoringOf, TeamSwapFields, type SwapRules } from './TeamSwapFields';

/**
 * How a team bout runs, on a team Tournament's Match rules (wizard plan, decision 8): three cards,
 * then the picked card's own settings. Relay: a swap rule other than survivor's (or none). Survivor:
 * the points each Fighter may take. Series of duels: the duels of each phase. The card is the
 * format's (`teamBoutOf`), and a pick writes through `withTeamBout`; a card whose switch the
 * scoring would refuse stays closed and says why, in the scoring's own words.
 */
const CARD: Record<TeamBout, { title: string; text: string }> = {
  relay: {
    title: 'organizer.tournaments.settings.teamBout.relayTitle',
    text: 'organizer.tournaments.settings.teamBout.relayText',
  },
  survivor: {
    title: 'organizer.tournaments.settings.teamBout.survivorTitle',
    text: 'organizer.tournaments.settings.teamBout.survivorText',
  },
  duels: {
    title: 'organizer.tournaments.settings.duels.switch',
    text: 'organizer.tournaments.settings.duels.help',
  },
};

/** The "who" choices each swap-rule card offers: Relay has every rule but survivor's. */
const WHOS: Record<Exclude<TeamBout, 'duels'>, ReadonlyArray<TeamSwapRule['who'] | 'none'>> = {
  relay: ['none', 'together', 'alternating'],
  survivor: ['own'],
};

export function TeamBoutCards({
  rules,
  tournamentId,
  venues,
  start,
}: {
  rules: SwapRules;
  tournamentId: string;
  venues: boolean;
  /** The swap rule the ruleset starts a Tournament from (the badge and Reset). */
  start?: TeamSwapRule | null;
}) {
  const { t } = useI18n();
  const { form, setForm } = rules;
  if (!form || !isTeam(rules)) return null;
  const bout = teamBoutOf(form);
  const scoring = scoringOf(rules, form, venues);
  const options = TEAM_BOUTS.map((value) => {
    const refusal = teamBoutRefusal(form, value, scoring);
    return {
      value,
      title: t(CARD[value].title),
      description: t(CARD[value].text),
      disabledWhy: refusal ? t(swapRefusalKey(refusal.code)) : null,
    };
  });
  const size = kindOfRow(rules.row ?? {}).teamDefaultSize;
  return (
    <div className="space-y-3">
      <ChoiceCards
        legend={t('organizer.tournaments.settings.teamBout.legend')}
        value={bout}
        options={options}
        onChange={(to) => setForm(withTeamBout(form, to, size, scoring))}
      />
      {bout === 'duels' && <DuelsFields rules={rules} tournamentId={tournamentId} />}
      {/* Under duels only a swap rule stored beside them (through the API): its refusal, and
          "No swap rule" to clear it in place. */}
      {(bout !== 'duels' || form.teamSwap) && (
        <TeamSwapFields
          rules={rules}
          venues={venues}
          start={start}
          whos={WHOS[bout === 'duels' ? 'relay' : bout]}
        />
      )}
    </div>
  );
}
