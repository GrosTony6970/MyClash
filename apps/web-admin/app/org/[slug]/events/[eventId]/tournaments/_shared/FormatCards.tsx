'use client';

import { useI18n } from '@myclash/next-i18n/client';
import {
  FORMAT_CARD_IDS,
  TEAM_CARDS,
  cardOf,
  withCard,
  type FormatCardId,
} from '@myclash/types/tournament-format';
import { ChoiceCards } from '@/components/ChoiceCards';
import { FormatDiagram } from '@/components/format-diagram/FormatDiagram';
import { FORMAT_CARD_WORDS } from '@/lib/format-card-words';
import { CLOSED_KEYS, closedWhy } from './format-words';
import type { TournamentFormatState } from './useTournamentFormat';

type Picked = FormatCardId | 'custom';

/**
 * The format cards (S3): the six common formats, each with its drawing, then Custom; a team
 * Tournament has its four (`TEAM_CARDS`), then Custom with what a team runs (ruling 1432). A card a phase of the
 * Tournament rules out stays shown, closed, with its reason (`closedWhy`). Picking a card writes its
 * start, rounds and ending (`withCard`): the cuts it can keep, the ranking and the sizes stay.
 * Custom keeps the format as it is and opens its own fields (`custom`).
 */
export function FormatCards({
  state,
  custom,
  onCustom,
}: {
  state: TournamentFormatState;
  custom: boolean;
  onCustom: (custom: boolean) => void;
}) {
  const { t } = useI18n();
  const { format, phases, closed } = state;
  const ids: Picked[] = [...(state.team ? TEAM_CARDS : FORMAT_CARD_IDS), 'custom'];
  const options = ids.map((id) => {
    const shown = id === 'custom' ? format : withCard(format, id);
    const why = id === 'custom' ? null : closedWhy(shown, phases, closed.fewestRounds);
    return {
      value: id,
      title: t(FORMAT_CARD_WORDS[id].title),
      description: t(FORMAT_CARD_WORDS[id].text),
      picture: <FormatDiagram format={shown} />,
      disabledWhy: why && t(CLOSED_KEYS[why]),
    };
  });
  return (
    <ChoiceCards
      legend={t('organizer.tournaments.formatCards.legend')}
      value={custom ? 'custom' : cardOf(format)}
      options={options}
      onChange={(id) => {
        onCustom(id === 'custom');
        if (id !== 'custom') state.set(withCard(format, id));
      }}
    />
  );
}

/** Why a part cannot change now, under it. */
export function Closed({ why }: { why: string }) {
  return <p className="text-xs font-medium text-warning">{why}</p>;
}
